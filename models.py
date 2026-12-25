from contextlib import contextmanager
from datetime import UTC, datetime
from secrets import token_hex

from flask_login import UserMixin
from flask_sqlalchemy import SQLAlchemy
from sqlalchemy import inspect

db = SQLAlchemy()

GIFT_AVAILABLE = "askida"
GIFT_RESERVED = "ayrildi"
GIFT_REDEEMED = "kullanildi"
CLAIM_PENDING = "bekliyor"
CLAIM_REDEEMED = "teslim"
CLAIM_EXPIRED = "expired"

# Prices are in cents (fening), so 500 means 5.00 BAM. Photos are in frontend/public/meals.
STARTER_MENU = (
    ("Lentil soup", 500, "Red lentils simmered with carrots, potatoes and fresh herbs.", "lentil-soup.jpg"),
    ("Chicken and rice", 1100, "Tender chicken with yellow rice, peas and carrots.", "chicken-and-rice.jpg"),
    ("Vegetable pasta", 900, "Tagliatelle tossed with asparagus, broad beans and peas.", "vegetable-pasta.jpg"),
    ("Grilled sandwich", 700, "Golden toasted bread with melted cheese.", "grilled-sandwich.jpg"),
    ("Falafel wrap", 850, "Crisp chickpea falafel wrapped in flatbread with fresh vegetables.", "falafel-wrap.jpg"),
    ("Mixed salad", 650, "Garden greens and seasonal vegetables with a light dressing.", "mixed-salad.jpg"),
)


def utc_now():
    # SQLite stores these timestamps without a timezone. All values represent UTC.
    return datetime.now(UTC).replace(tzinfo=None)


class User(UserMixin, db.Model):
    __table_args__ = (db.CheckConstraint("balance_cents >= 0", name="ck_user_balance_nonnegative"),)

    id = db.Column(db.Integer, primary_key=True)
    name = db.Column(db.String(80), nullable=False)
    email = db.Column(db.String(120), unique=True, nullable=False)
    password_hash = db.Column(db.String(200), nullable=False)
    role = db.Column(db.String(10), nullable=False)
    balance_cents = db.Column(db.Integer, nullable=False, default=0, server_default=db.text("0"))


class Venue(db.Model):
    id = db.Column(db.Integer, primary_key=True)
    owner_id = db.Column(db.ForeignKey("user.id"), nullable=False)
    name = db.Column(db.String(80), nullable=False)
    address = db.Column(db.String(200), nullable=False)
    approved = db.Column(db.Boolean, nullable=False, default=False, server_default=db.false())
    latitude = db.Column(db.Float)
    longitude = db.Column(db.Float)


class Offer(db.Model):
    id = db.Column(db.Integer, primary_key=True)
    venue_id = db.Column(db.ForeignKey("venue.id"), nullable=False)
    title = db.Column(db.String(80), nullable=False)
    description = db.Column(db.String(160))
    photo = db.Column(db.String(80))
    normal_price = db.Column(db.Float, nullable=False)
    student_price = db.Column(db.Float, nullable=False)
    active = db.Column(db.Boolean, nullable=False, default=True, server_default=db.true())
    venue = db.relationship(Venue)

    @classmethod
    def public_query(cls):
        return cls.query.join(Venue).filter(cls.active.is_(True), Venue.approved.is_(True))


class Gift(db.Model):
    id = db.Column(db.Integer, primary_key=True)
    donor_id = db.Column(db.ForeignKey("user.id"), nullable=False)
    offer_id = db.Column(db.ForeignKey("offer.id"), nullable=False)
    status = db.Column(db.String(10), default=GIFT_AVAILABLE)
    meal_title = db.Column(db.String(80))


class Claim(db.Model):
    __table_args__ = (
        db.Index("ix_claim_student_reference", "student_id", "reference_id", unique=True),
        db.Index("ix_claim_receipt_token", "receipt_token", unique=True),
        db.CheckConstraint("paid_cents >= 0", name="ck_claim_paid_nonnegative"),
    )

    id = db.Column(db.Integer, primary_key=True)
    student_id = db.Column(db.ForeignKey("user.id"), nullable=False)
    offer_id = db.Column(db.ForeignKey("offer.id"), nullable=False)
    gift_id = db.Column(db.ForeignKey("gift.id"))
    qr_code = db.Column(db.String(16), unique=True, nullable=False)
    status = db.Column(db.String(10), default=CLAIM_PENDING)
    created_at = db.Column(db.DateTime, nullable=False, default=utc_now)
    redeemed_at = db.Column(db.DateTime)
    reference_id = db.Column(db.String(36))
    paid_cents = db.Column(db.Integer)
    meal_title = db.Column(db.String(80))
    refunded_at = db.Column(db.DateTime)
    receipt_token = db.Column(db.String(48), default=lambda: token_hex(24))
    offer = db.relationship(Offer)


class SavedCard(db.Model):
    __table_args__ = (
        db.Index("ix_saved_card_one_default", "user_id", unique=True, sqlite_where=db.text("is_default = 1")),
        {"sqlite_autoincrement": True},
    )

    id = db.Column(db.Integer, primary_key=True)
    user_id = db.Column(db.ForeignKey("user.id"), nullable=False, index=True)
    cardholder_name = db.Column(db.String(80), nullable=False)
    brand = db.Column(db.String(24), nullable=False)
    last_four = db.Column(db.String(4), nullable=False)
    expiry_month = db.Column(db.Integer, nullable=False)
    expiry_year = db.Column(db.Integer, nullable=False)
    is_default = db.Column(db.Boolean, nullable=False, default=False)
    created_at = db.Column(db.DateTime, nullable=False, default=utc_now)


class WalletTransaction(db.Model):
    __table_args__ = (db.UniqueConstraint("user_id", "type", "reference_id"),)

    id = db.Column(db.Integer, primary_key=True)
    user_id = db.Column(db.ForeignKey("user.id"), nullable=False)
    type = db.Column(db.String(24), nullable=False)
    amount_cents = db.Column(db.Integer, nullable=False)
    description = db.Column(db.String(240), nullable=False)
    created_at = db.Column(db.DateTime, nullable=False, default=utc_now)
    related_offer_id = db.Column(db.ForeignKey("offer.id"))
    reference_id = db.Column(db.String(36), nullable=False)
    request_signature = db.Column(db.String(100))


@contextmanager
def write_transaction():
    # Acquire SQLite's write lock before checking mutable state or selecting a gift.
    db.session.execute(db.text("BEGIN IMMEDIATE"))
    try:
        yield
        db.session.commit()
    except BaseException:
        db.session.rollback()
        raise


def add_starter_menu(venue_id):
    db.session.add_all([
        Offer(venue_id=venue_id, title=title, description=description, photo=photo,
              normal_price=cents / 100, student_price=cents / 100)
        for title, cents, description, photo in STARTER_MENU
    ])


def initialize_database():
    """Create missing tables, then add the meal detail columns to a database made by an earlier version."""
    with db.engine.begin() as connection:
        # Take the write lock first, so two processes starting together cannot both add a column.
        connection.exec_driver_sql("BEGIN IMMEDIATE")
        db.metadata.create_all(connection)
        columns = {column["name"] for column in inspect(connection).get_columns("offer")}
        for field, size in (("description", 160), ("photo", 80)):
            if field in columns:
                continue
            connection.exec_driver_sql(f"ALTER TABLE offer ADD COLUMN {field} VARCHAR({size})")
            # Runs only when the column is new, so a restaurant's later edits are never overwritten.
            for title, _, description, photo in STARTER_MENU:
                value = description if field == "description" else photo
                connection.execute(db.update(Offer).where(Offer.title == title).values({field: value}))
