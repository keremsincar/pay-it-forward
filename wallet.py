import re
from datetime import UTC, date, timedelta
from decimal import Decimal, InvalidOperation, ROUND_HALF_UP
from uuid import UUID

from flask import Blueprint, abort, jsonify, request
from flask_login import current_user

from auth import PUBLIC_ROLES, require_roles, text_field
from models import CLAIM_PENDING, Claim, SavedCard, User, WalletTransaction, db, utc_now, write_transaction

wallet = Blueprint("wallet", __name__)
MAX_BALANCE_CENTS = 999_999_999_999
MAX_SAFE_BALANCE_CENTS = 9_007_199_254_740_991
CARD_BRANDS = ("Visa", "Mastercard", "American Express", "Discover", "Demo Card")
# The transaction types each role can have, in the order the filter shows them.
TRANSACTION_TYPES = {
    "ogrenci": ("top_up", "meal_purchase", "refund"),
    "bagisci": ("top_up", "gift_purchase"),
    "mekan": ("top_up", "venue_payment", "refund"),
}
HISTORY_DAYS = {"all": None, "7": 7, "30": 30}
INSUFFICIENT_BALANCE = "Insufficient balance. Please add money to your wallet."


def price_in_cents(value, *, round_legacy=False):
    if type(value) not in (int, float, str):
        return None
    text = str(value).strip()
    if not text or len(text) > 40:
        return None
    try:
        amount = Decimal(text)
    except InvalidOperation:
        return None
    if not amount.is_finite() or not 0 <= amount <= Decimal(MAX_BALANCE_CENTS).scaleb(-2):
        return None
    if not amount:
        return 0
    cents = int((amount * 100).to_integral_value(rounding=ROUND_HALF_UP))
    if round_legacy or amount == Decimal(cents).scaleb(-2):
        return cents
    return None


def money_text(cents):
    units, fractional = divmod(cents, 100)
    return f"{units:,}.{fractional:02d} BAM"


def transaction_reference(data):
    reference = data.get("reference_id")
    if not isinstance(reference, str) or len(reference) != 36:
        abort(400, "A valid confirmation reference is required.")
    try:
        return str(UUID(reference))
    except ValueError:
        abort(400, "A valid confirmation reference is required.")


def previous_transaction(user_id, kind, reference, signature):
    transaction = WalletTransaction.query.filter_by(
        user_id=user_id, type=kind, reference_id=reference,
    ).one_or_none()
    if transaction is not None and transaction.request_signature != signature:
        abort(409, "This confirmation reference was already used for another transaction.")
    return transaction


def change_balance(user, kind, amount, description, reference, *, offer_id=None, signature=None):
    balance = user.balance_cents + amount
    if balance < 0:
        abort(400, INSUFFICIENT_BALANCE)
    limit = MAX_SAFE_BALANCE_CENTS if kind == "refund" else MAX_BALANCE_CENTS
    if amount > 0 and balance > limit:
        abort(409, "This transaction would exceed the wallet balance limit.")

    user.balance_cents = balance
    db.session.add(WalletTransaction(
        user_id=user.id, type=kind, amount_cents=amount, description=description,
        reference_id=reference, related_offer_id=offer_id, request_signature=signature,
    ))


def card_details(card):
    return {
        "id": card.id, "cardholder_name": card.cardholder_name, "brand": card.brand,
        "last_four": card.last_four, "expiry_month": card.expiry_month,
        "expiry_year": card.expiry_year, "is_default": card.is_default,
    }


def recent_transactions(user_id, kind, days):
    query = WalletTransaction.query.filter_by(user_id=user_id)
    if kind != "all":
        query = query.filter_by(type=kind)
    if days is not None:
        query = query.filter(WalletTransaction.created_at >= utc_now() - timedelta(days=days))
    transactions = query.order_by(WalletTransaction.id.desc()).limit(25).all()
    return [
        {
            "id": transaction.id, "type": transaction.type, "amount_cents": transaction.amount_cents,
            "description": transaction.description,
            "created_at": transaction.created_at.replace(tzinfo=UTC).isoformat(),
        }
        for transaction in transactions
    ]


def owned_card(card_id):
    if card_id > 2**63 - 1:
        abort(404, "Saved card not found.")
    card = SavedCard.query.filter_by(id=card_id, user_id=current_user.id).first()
    if card is None:
        abort(404, "Saved card not found.")
    return card


@wallet.get("/api/wallet")
@require_roles(*PUBLIC_ROLES)
def get_wallet():
    types = TRANSACTION_TYPES[current_user.role]
    kind, days = request.args.get("type", "all"), request.args.get("days", "all")
    if kind != "all" and kind not in types:
        abort(400, "Choose a valid transaction type.")
    if days not in HISTORY_DAYS:
        abort(400, "Choose a valid date range.")
    cards = SavedCard.query.filter_by(user_id=current_user.id).order_by(
        SavedCard.is_default.desc(), SavedCard.id,
    ).all()
    return jsonify(
        balance_cents=current_user.balance_cents,
        cards=[card_details(card) for card in cards],
        transaction_types=types,
        transactions=recent_transactions(current_user.id, kind, HISTORY_DAYS[days]),
    )


@wallet.post("/api/wallet/cards")
@require_roles(*PUBLIC_ROLES)
def add_card():
    data = request.get_json()
    if "card_number" in data or "cvv" in data:
        abort(400, "Send only the masked demo card details.")
    name = text_field(data, "cardholder_name", "Demo cardholder name", 80)
    if any(character.isdigit() for character in name):
        abort(400, "Use a demo cardholder name without numbers.")
    brand, last_four = data.get("brand"), data.get("last_four")
    if brand not in CARD_BRANDS:
        abort(400, "Select a demo card brand.")
    if not isinstance(last_four, str) or re.fullmatch(r"[0-9]{4}", last_four) is None:
        abort(400, "Enter exactly four demo digits.")

    month, year = data.get("expiry_month"), data.get("expiry_year")
    today = date.today()
    if type(month) is not int or type(year) is not int or not 1 <= month <= 12:
        abort(400, "Enter a valid expiration month and year.")
    if (year, month) <= (today.year, today.month) or year > today.year + 20:
        abort(400, "Enter an expiration date within the next 20 years.")

    with write_transaction():
        user_id = current_user.id
        first_card = SavedCard.query.filter_by(user_id=user_id).first() is None
        db.session.add(SavedCard(
            user_id=user_id, cardholder_name=name, brand=brand, last_four=last_four,
            expiry_month=month, expiry_year=year, is_default=first_card,
        ))
    return jsonify(message="Demo card added.")


@wallet.post("/api/wallet/cards/<int:card_id>/default")
@require_roles(*PUBLIC_ROLES)
def set_default_card(card_id):
    with write_transaction():
        card = owned_card(card_id)
        db.session.execute(
            db.update(SavedCard).where(SavedCard.user_id == card.user_id, SavedCard.is_default.is_(True))
            .values(is_default=False)
        )
        card.is_default = True
    return jsonify(message="Default card updated.")


@wallet.post("/api/wallet/cards/<int:card_id>/remove")
@require_roles(*PUBLIC_ROLES)
def remove_card(card_id):
    with write_transaction():
        card = owned_card(card_id)
        replacement = None
        if card.is_default:
            replacement = SavedCard.query.filter(
                SavedCard.user_id == card.user_id, SavedCard.id != card.id,
            ).order_by(SavedCard.id).first()
        db.session.delete(card)
        if replacement is not None:
            db.session.flush()
            replacement.is_default = True
    return jsonify(message="Demo card removed.")


@wallet.post("/api/wallet/top-up")
@require_roles(*PUBLIC_ROLES)
def top_up():
    data = request.get_json()
    amount, card_id = data.get("amount_cents"), data.get("card_id")
    if type(amount) is not int or not 0 < amount <= MAX_BALANCE_CENTS:
        abort(400, "Enter a positive amount within the wallet limit.")
    if type(card_id) is not int or not 0 < card_id <= 2**63 - 1:
        abort(400, "Select one of your saved demo cards.")
    reference = transaction_reference(data)
    signature = f"{card_id}:{amount}"

    with write_transaction():
        user = db.session.get(User, current_user.id, populate_existing=True)
        if previous_transaction(user.id, "top_up", reference, signature) is None:
            card = owned_card(card_id)
            today = date.today()
            if (card.expiry_year, card.expiry_month) < (today.year, today.month):
                abort(400, "This demo card has expired. Select another card.")
            pending_payments = db.session.scalar(
                db.select(db.func.coalesce(db.func.sum(Claim.paid_cents), 0)).where(
                    Claim.student_id == user.id, Claim.status == CLAIM_PENDING,
                    Claim.paid_cents > 0, Claim.refunded_at.is_(None),
                )
            )
            if user.balance_cents + amount + pending_payments > MAX_BALANCE_CENTS:
                abort(409, "This top up would exceed the wallet limit, including pending meal refunds.")
            change_balance(user, "top_up", amount, f"Wallet top up using {card.brand} •••• {card.last_four}",
                           reference, signature=signature)
        balance = user.balance_cents

    return jsonify(message=f"{money_text(amount)} was added to your balance.", balance_cents=balance)
