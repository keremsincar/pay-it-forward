import os
import sqlite3
import unittest
from datetime import date, timedelta
from pathlib import Path
from tempfile import TemporaryDirectory
from unittest.mock import patch
from uuid import uuid4

# Importing the Flask module also initializes its default app. Keep that database isolated.
with patch.dict(os.environ, {
    "ASKIDA_DATABASE_URI": "sqlite:///:memory:",
    "ASKIDA_SECRET_KEY": "local-test-only",
}):
    from app import create_app

from auth import failed_logins
from models import Claim, Offer, WalletTransaction, db, initialize_database, utc_now

MEAL_PHOTOS = Path(__file__).parent.parent / "frontend" / "public" / "meals"


class MealRulesTests(unittest.TestCase):
    def setUp(self):
        failed_logins.clear()
        self.app = create_app({
            "TESTING": True,
            "SQLALCHEMY_DATABASE_URI": "sqlite:///:memory:",
            "SECRET_KEY": "local-test-only",
        })
        self.password = "test-password"
        self.venue = self.register("venue", "mekan")
        self.student = self.register("student", "ogrenci")
        self.second = self.register("second", "ogrenci")
        self.donor = self.register("donor", "bagisci")
        self.admin = self.app.test_client()
        result = self.app.test_cli_runner().invoke(
            args=["create-admin", "--name", "Admin", "--email", "admin@example.test"],
            input=f"{self.password}\n{self.password}\n",
        )
        self.assertEqual(result.exit_code, 0, result.output)
        self.call(self.admin, "POST", "/login", email="admin@example.test", password=self.password)
        self.call(self.venue, "POST", "/venues", name="Test Restaurant", address="Ilidža")
        self.venue_id = self.call(self.venue, "GET", "/panel")[0]["id"]
        self.menu = {meal["title"]: meal for meal in self.call(self.venue, "GET", "/venue/offers")}

    def call(self, client, method, path, expected=200, **body):
        response = client.open(
            "/api" + path, method=method,
            **({"json": body} if method != "GET" else {}),
        )
        self.assertEqual(response.status_code, expected, response.get_json())
        return response.get_json()

    def register(self, name, role):
        client = self.app.test_client()
        domain = "@ssst.edu.ba" if role == "ogrenci" else "@example.test"
        self.call(client, "POST", "/register", name=name, email=name + domain, password=self.password, role=role)
        return client

    def approve(self):
        self.call(self.admin, "POST", f"/admin/venues/{self.venue_id}/approve")

    def fund(self, client, amount):
        self.call(client, "POST", "/wallet/cards", cardholder_name="Demo Card", brand="Visa",
                  last_four="4242", expiry_month=1, expiry_year=date.today().year + 2)
        card = self.call(client, "GET", "/wallet")["cards"][0]
        self.call(client, "POST", "/wallet/top-up", card_id=card["id"], amount_cents=amount,
                  reference_id=str(uuid4()))

    def balance(self, client):
        return self.call(client, "GET", "/me")["user"]["balance_cents"]

    def price(self, title, normal, student):
        offer_id = self.menu[title]["id"]
        self.call(self.venue, "PATCH", f"/offers/{offer_id}", normal_price=normal, student_price=student)
        return offer_id

    def get_claim(self, client, claim_id):
        return next(claim for claim in self.call(client, "GET", "/panel") if claim["id"] == claim_id)

    def expire(self, claim_id):
        with self.app.app_context():
            claim = db.session.get(Claim, claim_id)
            claim.created_at = utc_now() - timedelta(hours=3)
            db.session.commit()

    def test_starter_menu_and_publication(self):
        self.assertEqual(len(self.menu), 6)
        self.assertTrue(all(meal["student"] == meal["normal"] for meal in self.menu.values()))
        self.assertEqual(self.call(self.student, "GET", "/offers"), [])
        self.assertEqual(self.call(self.donor, "GET", "/offers"), [])
        self.call(self.student, "POST", f"/admin/venues/{self.venue_id}/approve", 403)
        self.approve()
        self.assertEqual(len(self.call(self.student, "GET", "/offers")), 6)
        self.assertEqual(len(self.call(self.donor, "GET", "/offers")), 6)
        offer = self.menu["Lentil soup"]["id"]
        self.call(self.venue, "PATCH", f"/offers/{offer}", 400, student_price=0.004)
        self.call(self.venue, "PATCH", f"/offers/{offer}", student_price=4)

    def test_qr_link_uses_network_origin_from_proxy(self):
        self.approve()
        offer = self.price("Lentil soup", 10, 0)
        self.call(self.student, "POST", f"/claim/{offer}")
        response = self.student.get("/api/panel", base_url="http://localhost:5173", headers={
            "X-Pay-It-Forward-Origin": "http://192.168.1.20:5173",
        })
        # The test client's session cookie belongs to localhost, so the same host remains authenticated.
        self.assertEqual(response.status_code, 200)
        claim = response.get_json()[0]
        self.assertEqual(claim["receipt_url"], f"http://192.168.1.20:5173/pass/{claim['receipt_token']}")
        receipt = self.app.test_client().get(f"/api/meal-receipts/{claim['receipt_token']}")
        self.assertEqual(receipt.status_code, 200)
        self.assertEqual(receipt.get_json()["title"], "Lentil soup")

    def test_gift_reservation_and_deactivation(self):
        self.approve()
        offer = self.price("Lentil soup", 10, 5)
        other_offer = self.price("Mixed salad", 10, 4)
        self.fund(self.donor, 3000)
        self.call(self.donor, "POST", f"/gift/{offer}", quantity=2, reference_id=str(uuid4()))
        self.call(self.donor, "POST", f"/gift/{other_offer}", quantity=1, reference_id=str(uuid4()))
        initial = self.call(self.student, "POST", f"/claim/{offer}", askidan=True)
        self.call(self.student, "POST", f"/claim/{offer}", 409, askidan=True)
        self.call(self.student, "POST", f"/claim/{other_offer}", 409, askidan=True)
        other = self.call(self.second, "POST", f"/claim/{offer}", askidan=True)
        self.call(self.venue, "POST", f"/offers/{offer}/deactivate", 409)
        self.call(self.venue, "PATCH", f"/offers/{offer}", 409, title="Replacement")
        self.expire(initial["claim_id"])
        self.assertEqual(self.get_claim(self.student, initial["claim_id"])["status"], "expired")
        replacement = self.call(self.student, "POST", f"/claim/{offer}", askidan=True)
        for student, claim in ((self.student, replacement), (self.second, other)):
            code = self.get_claim(student, claim["claim_id"])["code"]
            self.call(self.venue, "POST", "/confirm", code=code)
        self.assertEqual(self.balance(self.donor), 1600)
        self.assertEqual(self.balance(self.venue), 1400)
        self.call(self.venue, "POST", f"/offers/{offer}/deactivate")
        self.call(self.venue, "POST", f"/offers/{offer}/reactivate")
        self.call(self.venue, "PATCH", f"/offers/{offer}", title="New soup")
        gifts = self.call(self.donor, "GET", "/panel")
        self.assertEqual(sum(gift["title"] == "Lentil soup" for gift in gifts), 2)

    def test_purchased_details_and_single_expiry_refund(self):
        self.approve()
        offer = self.price("Chicken and rice", 10, 6)
        self.fund(self.student, 2000)
        first = self.call(self.student, "POST", f"/claim/{offer}", unit_price_cents=600,
                          reference_id=str(uuid4()))
        self.call(self.venue, "PATCH", f"/offers/{offer}", title="New chicken menu", student_price=7)
        old = self.get_claim(self.student, first["claim_id"])
        receipt = self.call(self.student, "GET", f"/meal-receipts/{old['receipt_token']}")
        self.assertEqual((receipt["title"], receipt["paid_cents"]), ("Chicken and rice", 600))
        self.call(self.venue, "POST", "/confirm", code=old["code"])
        second = self.call(self.student, "POST", f"/claim/{offer}", unit_price_cents=700,
                           reference_id=str(uuid4()))
        self.assertEqual(self.balance(self.student), 700)
        self.assertEqual(self.balance(self.venue), 1300)
        self.expire(second["claim_id"])
        for _ in range(2):
            self.assertEqual(self.balance(self.student), 1400)
            self.assertEqual(self.balance(self.venue), 600)
        history = self.call(self.student, "GET", "/wallet")["transactions"]
        self.assertEqual([row["amount_cents"] for row in history if row["type"] == "refund"], [700])
        expired = self.get_claim(self.student, second["claim_id"])
        self.assertIsNotNone(expired["refunded_at"])
        self.call(self.venue, "POST", "/confirm", 400, code=expired["code"])

    def test_one_donated_meal_every_24_hours(self):
        self.approve()
        offer = self.price("Lentil soup", 10, 5)
        self.fund(self.donor, 3000)
        self.call(self.donor, "POST", f"/gift/{offer}", quantity=3, reference_id=str(uuid4()))
        first = self.call(self.student, "POST", f"/claim/{offer}", askidan=True)
        self.call(self.venue, "POST", "/confirm", code=self.get_claim(self.student, first["claim_id"])["code"])
        refused = self.call(self.student, "POST", f"/claim/{offer}", 409, askidan=True)
        self.assertIn("24 hours", refused["error"])
        # The limit is personal: another student can still use the pool.
        self.call(self.second, "POST", f"/claim/{offer}", askidan=True)
        with self.app.app_context():
            db.session.get(Claim, first["claim_id"]).redeemed_at = utc_now() - timedelta(hours=25)
            db.session.commit()
        self.call(self.student, "POST", f"/claim/{offer}", askidan=True)

    def test_registration_rules(self):
        client = self.app.test_client()
        account = {"name": "New", "email": "new@example.test", "password": "long-enough", "role": "bagisci"}
        self.call(client, "POST", "/register", 400, **{**account, "password": "short"})
        self.call(client, "POST", "/register", 400, **{**account, "email": "not-an-email"})
        self.call(client, "POST", "/register", 400, **{**account, "role": "admin"})
        self.call(client, "POST", "/register", 400, **{**account, "role": "ogrenci"})
        self.call(client, "POST", "/register", **account)
        self.call(client, "POST", "/register", 400, **account)

    def test_repeated_wrong_passwords_are_blocked(self):
        client = self.app.test_client()
        for _ in range(5):
            self.call(client, "POST", "/login", 400, email="venue@example.test", password="wrong")
        self.call(client, "POST", "/login", 429, email="venue@example.test", password=self.password)
        self.call(client, "POST", "/login", email="donor@example.test", password=self.password)

    def test_role_permissions(self):
        self.approve()
        offer = self.price("Lentil soup", 10, 0)
        claim_id = self.call(self.student, "POST", f"/claim/{offer}")["claim_id"]
        code = self.get_claim(self.student, claim_id)["code"]
        other_venue = self.register("other", "mekan")
        self.call(other_venue, "POST", "/confirm", 403, code=code)
        self.call(other_venue, "PATCH", f"/offers/{offer}", 403, title="Changed")
        self.call(self.student, "POST", "/confirm", 403, code=code)
        self.call(self.admin, "GET", "/wallet", 403)
        self.call(self.app.test_client(), "GET", "/panel", 401)

    def test_qr_image_only_for_pending_claims(self):
        self.approve()
        offer = self.price("Lentil soup", 10, 0)
        claim_id = self.call(self.student, "POST", f"/claim/{offer}")["claim_id"]
        pending = self.get_claim(self.student, claim_id)
        self.assertTrue(pending["qr"].startswith("data:image/svg+xml;base64,"))
        self.call(self.venue, "POST", "/confirm", code=pending["code"])
        self.assertIsNone(self.get_claim(self.student, claim_id)["qr"])

    def test_seed_demo(self):
        app = create_app({"TESTING": True, "SQLALCHEMY_DATABASE_URI": "sqlite:///:memory:", "SECRET_KEY": "x"})
        self.assertEqual(app.test_cli_runner().invoke(args=["seed-demo"]).exit_code, 0)
        self.assertNotEqual(app.test_cli_runner().invoke(args=["seed-demo"]).exit_code, 0)
        student = app.test_client()
        self.call(student, "POST", "/login", email="student@demo.edu.ba", password="demo1234")
        soup = next(offer for offer in self.call(student, "GET", "/offers") if offer["waiting"])
        self.assertEqual((soup["title"], soup["waiting"]), ("Lentil soup", 3))
        self.call(student, "POST", f"/claim/{soup['id']}", askidan=True)


    def test_account_shows_email(self):
        user = self.call(self.student, "GET", "/me")["user"]
        self.assertEqual((user["email"], user["role"]), ("student@ssst.edu.ba", "ogrenci"))

    def test_meal_description_and_photo(self):
        template = self.call(self.student, "GET", "/menu-template")
        self.assertEqual(len(template), 6)
        for meal in template:
            self.assertTrue(meal["description"])
            self.assertTrue((MEAL_PHOTOS / meal["photo"]).is_file())
            self.assertEqual(self.menu[meal["title"]]["photo"], meal["photo"])
        self.approve()
        path = f"/offers/{self.menu['Lentil soup']['id']}"
        self.call(self.venue, "PATCH", path, description="  Fresh soup  ", photo="mixed-salad.jpg")
        self.call(self.venue, "PATCH", path, student_price=4)
        soup = self.call(self.student, "GET", "/offers")[0]
        self.assertEqual((soup["description"], soup["photo"]), ("Fresh soup", "mixed-salad.jpg"))
        for invalid in ({"description": "x" * 161}, {"description": 5}, {"photo": "../secret.jpg"}, {"photo": ["a"]}):
            self.call(self.venue, "PATCH", path, 400, **invalid)
        self.call(self.venue, "PATCH", path, description="", photo="")
        soup = self.call(self.student, "GET", "/offers")[0]
        self.assertEqual((soup["description"], soup["photo"]), (None, None))

    def test_transaction_filters(self):
        user_id = self.call(self.student, "GET", "/me")["user"]["id"]
        with self.app.app_context():
            # The older purchases are outside the latest 25 rows, so filtering must happen before the limit.
            rows = [("meal_purchase", 40), ("meal_purchase", 10), ("meal_purchase", 2)] + [("top_up", 1)] * 26
            db.session.add_all([
                WalletTransaction(user_id=user_id, type=kind, amount_cents=100, description=f"{age} days",
                                  created_at=utc_now() - timedelta(days=age), reference_id=str(uuid4()))
                for kind, age in rows
            ])
            db.session.commit()
        self.assertEqual(len(self.call(self.student, "GET", "/wallet")["transactions"]), 25)
        for days, expected in (("all", ["2 days", "10 days", "40 days"]), ("30", ["2 days", "10 days"]), ("7", ["2 days"])):
            found = self.call(self.student, "GET", f"/wallet?type=meal_purchase&days={days}")["transactions"]
            self.assertEqual([row["description"] for row in found], expected)
        for query in ("type=unknown", "type=gift_purchase", "days=14", "days=x"):
            self.call(self.student, "GET", f"/wallet?{query}", 400)
        self.assertIn("gift_purchase", self.call(self.donor, "GET", "/wallet")["transaction_types"])


class DatabaseUpgradeTests(unittest.TestCase):
    def test_old_database_gets_new_columns_once(self):
        with TemporaryDirectory() as folder:
            path = Path(folder) / "old.db"
            connection = sqlite3.connect(path)
            connection.executescript("""
                CREATE TABLE offer (id INTEGER PRIMARY KEY, venue_id INTEGER NOT NULL, title VARCHAR(80) NOT NULL,
                    normal_price FLOAT NOT NULL, student_price FLOAT NOT NULL, active BOOLEAN NOT NULL DEFAULT 1);
                INSERT INTO offer VALUES (1, 1, 'Lentil soup', 9, 6, 1), (2, 1, 'House special', 14, 12, 1);
            """)
            connection.close()
            app = create_app({"TESTING": True, "SQLALCHEMY_DATABASE_URI": f"sqlite:///{path}", "SECRET_KEY": "x"})
            with app.app_context():
                soup, special = db.session.get(Offer, 1), db.session.get(Offer, 2)
                self.assertEqual((soup.photo, soup.normal_price, soup.student_price), ("lentil-soup.jpg", 9, 6))
                self.assertEqual((special.description, special.photo), (None, None))
                soup.description = "Edited by the restaurant"
                db.session.commit()
                initialize_database()
                db.session.expire_all()
                self.assertEqual(db.session.get(Offer, 1).description, "Edited by the restaurant")
                db.session.remove()
                db.engine.dispose()


if __name__ == "__main__":
    unittest.main()
