import base64
import re
import secrets
from datetime import UTC, timedelta
from urllib.parse import urlsplit
from uuid import uuid4

import qrcode
from qrcode.image.svg import SvgPathFillImage
from flask import Blueprint, abort, jsonify, request
from flask_login import current_user
from sqlalchemy import and_, or_

from auth import require_roles
from models import (
    CLAIM_EXPIRED, CLAIM_PENDING, CLAIM_REDEEMED, GIFT_AVAILABLE, GIFT_REDEEMED, GIFT_RESERVED, Claim, Gift, Offer, User, Venue, WalletTransaction, db, utc_now, write_transaction,
)
from wallet import (
    INSUFFICIENT_BALANCE, change_balance, money_text, previous_transaction, price_in_cents, transaction_reference,
)

claims = Blueprint("claims", __name__)
CLAIM_LIFETIME = timedelta(hours=2)
GIFT_CLAIM_INTERVAL = timedelta(hours=24)
MAX_GIFT_QUANTITY = 100


def expire_claims(now):
    cutoff = now - CLAIM_LIFETIME
    expired = (Claim.status == CLAIM_PENDING, Claim.created_at <= cutoff)
    refundable = Claim.query.filter(refund_due(cutoff)).all()
    for claim in refundable:
        student = db.session.get(User, claim.student_id, populate_existing=True)
        venue = db.session.get(User, claim.offer.venue.owner_id, populate_existing=True)
        title = claim.meal_title or claim.offer.title
        change_balance(venue, "refund", -claim.paid_cents, f"Refunded expired meal: {title}",
                       claim.reference_id, offer_id=claim.offer_id)
        change_balance(student, "refund", claim.paid_cents, f"Refund for expired meal: {title}",
                       claim.reference_id, offer_id=claim.offer_id)
        claim.refunded_at = now
        db.session.flush()

    expired_gifts = db.select(Claim.gift_id).where(*expired)
    # Keep any gift that is still linked to a redeemed claim or another valid claim.
    held_gifts = db.select(Claim.id).where(
        Claim.gift_id == Gift.id,
        or_(
            Claim.status == CLAIM_REDEEMED,
            (Claim.status == CLAIM_PENDING) & (Claim.created_at > cutoff),
        ),
    )
    db.session.execute(
        db.update(Gift)
        .where(Gift.status == GIFT_RESERVED, Gift.id.in_(expired_gifts), ~held_gifts.exists())
        .values(status=GIFT_AVAILABLE)
    )
    db.session.execute(db.update(Claim).where(*expired).values(status=CLAIM_EXPIRED, gift_id=None))


def refund_due(cutoff):
    return and_(
        Claim.paid_cents > 0, Claim.refunded_at.is_(None), Claim.reference_id.is_not(None),
        or_(Claim.status == CLAIM_EXPIRED,
            and_(Claim.status == CLAIM_PENDING, Claim.created_at <= cutoff)),
    )


def refresh_expired_claims():
    cutoff = utc_now() - CLAIM_LIFETIME
    expired_id = db.session.scalar(
        db.select(Claim.id)
        .where(or_(and_(Claim.status == CLAIM_PENDING, Claim.created_at <= cutoff), refund_due(cutoff)))
        .limit(1)
    )
    if expired_id is not None:
        with write_transaction():
            expire_claims(utc_now())


def qr_image(code):
    svg = qrcode.make(code, image_factory=SvgPathFillImage).to_string()
    return "data:image/svg+xml;base64," + base64.b64encode(svg).decode("ascii")


def meal_pass_url(token):
    origin = urlsplit(request.host_url)
    try:
        supplied = urlsplit(request.headers.get("X-Pay-It-Forward-Origin", ""))
        if supplied.scheme in ("http", "https") and supplied.hostname and not supplied.username and not supplied.password:
            origin = supplied
    except ValueError:
        pass
    return f"{origin.scheme}://{origin.netloc}/pass/{token}"


def available_gifts(offer_id):
    return Gift.query.filter_by(offer_id=offer_id, status=GIFT_AVAILABLE)


def student_claim_details(claim):
    receipt_url = meal_pass_url(claim.receipt_token)
    return {
        "id": claim.id, "title": claim.meal_title or claim.offer.title, "venue": claim.offer.venue.name,
        "status": claim.status, "code": claim.qr_code, "paid_cents": claim.paid_cents,
        "refunded_at": claim.refunded_at.replace(tzinfo=UTC).isoformat() if claim.refunded_at else None,
        "qr": qr_image(receipt_url) if claim.status == CLAIM_PENDING else None,
        "receipt_token": claim.receipt_token,
        "receipt_url": receipt_url,
        "expires_at": (claim.created_at.replace(tzinfo=UTC) + CLAIM_LIFETIME).isoformat(),
    }


def receipt_details(claim):
    venue = claim.offer.venue
    return {
        "title": claim.meal_title or claim.offer.title, "venue": venue.name, "address": venue.address,
        "latitude": venue.latitude, "longitude": venue.longitude, "status": claim.status,
        "paid_cents": claim.paid_cents,
        "refunded_at": claim.refunded_at.replace(tzinfo=UTC).isoformat() if claim.refunded_at else None,
        "expires_at": (claim.created_at.replace(tzinfo=UTC) + CLAIM_LIFETIME).isoformat(),
        "redeemed_at": claim.redeemed_at.replace(tzinfo=UTC).isoformat() if claim.redeemed_at else None,
        "can_redeem": bool(current_user.is_authenticated and current_user.role == "mekan"
                           and current_user.id == venue.owner_id and claim.status == CLAIM_PENDING),
    }


@claims.get("/api/meal-receipts/<token>")
def meal_receipt(token):
    if not re.fullmatch(r"[a-f0-9]{48}", token):
        abort(404, "Meal pass not found.")
    refresh_expired_claims()
    claim = Claim.query.filter_by(receipt_token=token).first_or_404()
    return jsonify(receipt_details(claim))


def find_claim(code):
    code = code.strip().lower()
    if re.fullmatch(r"[a-f0-9]{48}", code):
        return Claim.query.filter_by(receipt_token=code).first()
    return Claim.query.filter_by(qr_code=code).first()


@claims.post("/api/claims/lookup")
@require_roles("mekan")
def lookup_claim():
    code = request.get_json().get("code")
    if not isinstance(code, str) or not code.strip():
        abort(400, "Enter or scan a meal pass.")
    refresh_expired_claims()
    claim = find_claim(code)
    if claim is None:
        abort(404, "Meal pass not found.")
    if claim.offer.venue.owner_id != current_user.id:
        abort(403, "This meal pass belongs to another restaurant.")
    return jsonify(receipt_details(claim))


def pay_venue(payer, offer, amount, reference, *, kind, description, venue_description, signature=None):
    recipient = db.session.get(User, offer.venue.owner_id, populate_existing=True)
    if recipient is None or recipient.role != "mekan":
        abort(409, "This venue cannot receive a wallet payment.")
    if WalletTransaction.query.filter_by(user_id=recipient.id, type="venue_payment", reference_id=reference).first():
        abort(409, "This confirmation reference was already used for another transaction.")
    change_balance(payer, kind, -amount, description, reference, offer_id=offer.id, signature=signature)
    change_balance(recipient, "venue_payment", amount, venue_description, reference, offer_id=offer.id)


@claims.get("/api/panel")
@require_roles("mekan", "ogrenci", "bagisci")
def panel():
    user = current_user
    if user.role == "mekan":
        venues = Venue.query.filter_by(owner_id=user.id).order_by(Venue.id).all()
        return jsonify([
            {"id": venue.id, "name": venue.name, "address": venue.address, "approved": venue.approved,
             "latitude": venue.latitude, "longitude": venue.longitude}
            for venue in venues
        ])

    refresh_expired_claims()
    if user.role == "ogrenci":
        history = Claim.query.filter_by(student_id=user.id).order_by(Claim.id.desc()).all()
        return jsonify([student_claim_details(claim) for claim in history])

    gifts = (
        db.session.query(Gift, Offer).join(Offer, Gift.offer_id == Offer.id)
        .filter(Gift.donor_id == user.id).order_by(Gift.id.desc()).all()
    )
    return jsonify([
        {"id": gift.id, "title": gift.meal_title or offer.title, "venue": offer.venue.name, "status": gift.status}
        for gift, offer in gifts
    ])


@claims.post("/api/gift/<int:offer_id>")
@require_roles("bagisci")
def gift_meal(offer_id):
    if offer_id > 2**63 - 1:
        abort(404, "Offer not found.")
    data = request.get_json()
    quantity = data.get("quantity", 1)
    if type(quantity) is not int or not 1 <= quantity <= MAX_GIFT_QUANTITY:
        abort(400, f"Enter a whole number of meals from 1 to {MAX_GIFT_QUANTITY}.")

    quoted_price = data.get("unit_price_cents")
    if "unit_price_cents" in data and (type(quoted_price) is not int or quoted_price <= 0):
        abort(400, "Enter a valid gift price.")

    reference = transaction_reference(data)
    signature = f"{offer_id}:{quantity}:{quoted_price}"
    meals = "meal" if quantity == 1 else "meals"
    with write_transaction():
        # Flask-Login may have loaded the user before this transaction locked SQLite.
        donor = db.session.get(User, current_user.id, populate_existing=True)
        previous = previous_transaction(donor.id, "gift_purchase", reference, signature)
        if previous is not None:
            total = -previous.amount_cents
        else:
            offer = Offer.public_query().filter(Offer.id == offer_id).first_or_404()
            if offer.student_price == 0:
                abort(400, "This meal is already free.")
            unit_price = price_in_cents(offer.student_price, round_legacy=True)
            if not unit_price:
                abort(400, "This offer has an invalid gift price.")
            if quoted_price is not None and quoted_price != unit_price:
                abort(409, "The meal price changed. Review the updated total before confirming.")

            total = unit_price * quantity
            pay_venue(donor, offer, total, reference, kind="gift_purchase",
                      description=f"Gifted {quantity} {meals} at {offer.venue.name}",
                      venue_description=f"Payment received for {quantity} gifted {meals}", signature=signature)
            db.session.add_all([Gift(donor_id=donor.id, offer_id=offer.id, meal_title=offer.title) for _ in range(quantity)])

        expire_claims(utc_now())
        waiting = available_gifts(offer_id).count()
        total_gifted = Gift.query.filter_by(donor_id=donor.id).count()
        balance = donor.balance_cents

    return jsonify(
        message=f"Thank you! You gifted {quantity} {meals}. {money_text(total)} was deducted from your wallet.",
        waiting=waiting, total_gifted=total_gifted, balance_cents=balance,
    )


@claims.post("/api/claim/<int:offer_id>")
@require_roles("ogrenci")
def claim_meal(offer_id):
    if offer_id > 2**63 - 1:
        abort(404, "Offer not found.")
    data = request.get_json()
    reference = transaction_reference(data) if "reference_id" in data else None
    gifted = data.get("askidan") is True
    quote = data.get("unit_price_cents")
    if "unit_price_cents" in data and (type(quote) is not int or quote < 0):
        abort(400, "Enter a valid meal price.")

    with write_transaction():
        student = db.session.get(User, current_user.id, populate_existing=True)
        now = utc_now()
        expire_claims(now)

        previous = Claim.query.filter_by(student_id=student.id, reference_id=reference).first() if reference else None
        if previous is not None:
            if previous.offer_id != offer_id or (quote is not None and quote != previous.paid_cents):
                abort(409, "This confirmation reference was already used for another claim.")
            return jsonify(claim_receipt(previous, student.balance_cents))

        offer = Offer.public_query().filter(Offer.id == offer_id).first_or_404()
        paid_cents = 0
        gift = None
        if gifted:
            active_gift = db.session.scalar(db.select(Claim.id).where(
                Claim.student_id == student.id, Claim.status == CLAIM_PENDING, Claim.gift_id.is_not(None),
            ).limit(1))
            if active_gift is not None:
                abort(409, "You already have a donated meal reserved. Collect it before claiming another.")
            # One donated meal per student in 24 hours keeps the pool fair for everyone.
            recent_gift = db.session.scalar(db.select(Claim.id).where(
                Claim.student_id == student.id, Claim.status == CLAIM_REDEEMED,
                Claim.gift_id.is_not(None), Claim.redeemed_at > now - GIFT_CLAIM_INTERVAL,
            ).limit(1))
            if recent_gift is not None:
                abort(409, "You can collect one donated meal every 24 hours. Please leave the rest for other students.")
            gift = available_gifts(offer.id).order_by(Gift.id).first()
            if gift is None:
                abort(400, "No gifted meals are currently available for this offer.")
            gift.status = GIFT_RESERVED
        else:
            paid_cents = price_in_cents(offer.student_price, round_legacy=True)
            if paid_cents is None or (paid_cents == 0 and offer.student_price != 0):
                abort(400, "This offer has an invalid meal price.")
            if quote is not None and quote != paid_cents:
                abort(409, "The meal price changed. Review the updated total before confirming.")
            if paid_cents > 0:
                if student.balance_cents < paid_cents:
                    abort(400, INSUFFICIENT_BALANCE)
                if reference is None:
                    abort(400, "Confirm the purchase with a valid confirmation reference.")
                pay_venue(student, offer, paid_cents, reference, kind="meal_purchase",
                          description=f"Purchased {offer.title} at {offer.venue.name}",
                          venue_description=f"Payment received for {offer.title}")

        code = secrets.token_hex(4)
        while Claim.query.filter_by(qr_code=code).first():
            code = secrets.token_hex(4)
        claim = Claim(
            student_id=student.id, offer_id=offer.id, gift_id=gift.id if gift else None,
            qr_code=code, created_at=now, reference_id=reference or str(uuid4()), paid_cents=paid_cents,
            meal_title=(gift.meal_title or offer.title) if gift else offer.title,
        )
        db.session.add(claim)
        db.session.flush()
        result = claim_receipt(claim, student.balance_cents)
    return jsonify(result)


def claim_receipt(claim, balance):
    if claim.status == CLAIM_EXPIRED:
        message = (f"This claim expired. {money_text(claim.paid_cents)} was refunded to your wallet."
                   if claim.refunded_at else "This claim has expired. Start a new claim from Offers.")
    elif claim.status == CLAIM_REDEEMED:
        message = "This claim has already been delivered."
    elif claim.paid_cents:
        message = f"{money_text(claim.paid_cents)} was deducted from your wallet. Your claim code is ready in your dashboard."
    else:
        message = "Your claim code is ready in your dashboard."

    return {
        "message": message, "claim_id": claim.id, "balance_cents": balance,
        "waiting": available_gifts(claim.offer_id).count(),
    }


@claims.post("/api/confirm")
@require_roles("mekan")
def confirm():
    code = request.get_json().get("code")
    if not isinstance(code, str) or not code.strip():
        abort(400, "Enter a student claim code.")

    with write_transaction():
        now = utc_now()
        expire_claims(now)
        claim = find_claim(code)
        if claim is None:
            return jsonify(error="This claim code does not exist."), 400
        if claim.offer.venue.owner_id != current_user.id:
            return jsonify(error="This claim code belongs to another venue owner."), 403
        if claim.status == CLAIM_REDEEMED:
            return jsonify(error="This claim code has already been used."), 400
        if claim.status == CLAIM_EXPIRED:
            return jsonify(error="This claim code has expired."), 400
        if claim.status != CLAIM_PENDING:
            return jsonify(error="This claim code cannot be redeemed."), 400

        if claim.gift_id is not None:
            gift = db.session.get(Gift, claim.gift_id)
            if gift is None or gift.status != GIFT_RESERVED or gift.offer_id != claim.offer_id:
                return jsonify(error="This gifted meal is no longer reserved for this claim."), 409
            gift.status = GIFT_REDEEMED
        claim.status = CLAIM_REDEEMED
        claim.redeemed_at = now
        message = f"Meal delivered: {claim.meal_title or claim.offer.title}. No payment is due."
    return jsonify(message=message)
