import click
from flask.cli import with_appcontext
from uuid import uuid4
from werkzeug.security import generate_password_hash

from models import Gift, Offer, User, Venue, add_starter_menu, db, write_transaction
from wallet import change_balance

DEMO_PASSWORD = "demo1234"
DEMO_USERS = (
    ("Demo Admin", "admin@demo.ba", "admin"),
    ("Demo Restaurant", "restaurant@demo.ba", "mekan"),
    ("Demo Donor", "donor@demo.ba", "bagisci"),
    ("Demo Student", "student@demo.edu.ba", "ogrenci"),
    ("Second Student", "student2@demo.edu.ba", "ogrenci"),
)
STUDENT_PRICES = {"Lentil soup": 3.5, "Chicken and rice": 8, "Vegetable pasta": 6.5}
GIFTED_MEALS = 3


@click.command("seed-demo")
@with_appcontext
def seed_demo():
    """Create local demo accounts, one approved restaurant and a few gifted meals."""
    if User.query.first() is not None:
        raise click.ClickException("The database already has accounts. Delete instance/askida.db to start again.")

    with write_transaction():
        users = {}
        for name, email, role in DEMO_USERS:
            users[email] = User(name=name, email=email, role=role, balance_cents=0,
                                password_hash=generate_password_hash(DEMO_PASSWORD))
        db.session.add_all(users.values())
        db.session.flush()
        owner, donor = users["restaurant@demo.ba"], users["donor@demo.ba"]

        venue = Venue(owner_id=owner.id, name="Demo Kitchen Ilidža", address="Ilidža, Sarajevo",
                      approved=True, latitude=43.8306, longitude=18.3077)
        db.session.add(venue)
        db.session.flush()
        add_starter_menu(venue.id)
        db.session.flush()
        for offer in Offer.query.filter_by(venue_id=venue.id):
            offer.student_price = STUDENT_PRICES.get(offer.title, offer.student_price)

        for user in (donor, users["student@demo.edu.ba"]):
            change_balance(user, "top_up", 5000, "Demo starting balance", str(uuid4()))
        soup = Offer.query.filter_by(venue_id=venue.id, title="Lentil soup").one()
        total, reference = round(soup.student_price * 100) * GIFTED_MEALS, str(uuid4())
        change_balance(donor, "gift_purchase", -total, f"Gifted {GIFTED_MEALS} meals at {venue.name}",
                       reference, offer_id=soup.id)
        change_balance(owner, "venue_payment", total, f"Payment received for {GIFTED_MEALS} gifted meals",
                       reference, offer_id=soup.id)
        db.session.add_all([
            Gift(donor_id=donor.id, offer_id=soup.id, meal_title=soup.title) for _ in range(GIFTED_MEALS)
        ])

    click.echo(f"Demo data is ready. Every account uses the password {DEMO_PASSWORD}:")
    for name, email, _ in DEMO_USERS:
        click.echo(f"  {email}  ({name})")
