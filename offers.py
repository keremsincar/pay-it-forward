from datetime import UTC, date, datetime, time, timedelta
from flask import Blueprint, abort, jsonify, request
from flask_login import current_user

from auth import require_roles, text_field
from claims import expire_claims, refresh_expired_claims
from models import (CLAIM_REDEEMED, GIFT_AVAILABLE, GIFT_RESERVED, STARTER_MENU, Claim, Gift, Offer, Venue,
                    add_starter_menu, db, utc_now, write_transaction)
from wallet import price_in_cents

offers = Blueprint("offers", __name__)
OUTSTANDING_GIFT_STATUSES = (GIFT_AVAILABLE, GIFT_RESERVED)
MAX_DESCRIPTION_LENGTH = 160
MEAL_PHOTOS = {photo for _, _, _, photo in STARTER_MENU}


@offers.get("/api/offers")
def list_offers():
    refresh_expired_claims()
    available = (
        db.select(Gift.offer_id, db.func.count(Gift.id).label("waiting"))
        .where(Gift.status == GIFT_AVAILABLE).group_by(Gift.offer_id).subquery()
    )
    waiting = db.func.coalesce(available.c.waiting, 0)
    query = (
        Offer.public_query().outerjoin(available, Offer.id == available.c.offer_id)
        .add_columns(Venue.name, Venue.address, waiting)
    )

    venue_name = request.args.get("venue", "").strip()
    venue_id = request.args.get("venue_id", type=int)
    if venue_id is not None:
        if not 0 < venue_id <= 2**63 - 1:
            abort(400, "Select a valid venue.")
        query = query.filter(Offer.venue_id == venue_id)
    if venue_name:
        query = query.filter(Venue.name.icontains(venue_name, autoescape=True))
    if request.args.get("free") == "1":
        query = query.filter(Offer.student_price == 0)
    if request.args.get("gifted") == "1":
        query = query.filter(waiting > 0)

    return jsonify([
        {
            "id": offer.id, "title": offer.title, "venue": name, "venue_id": offer.venue_id, "address": address,
            "description": offer.description, "photo": offer.photo,
            "normal": offer.normal_price, "student": offer.student_price,
            "normal_cents": price_in_cents(offer.normal_price, round_legacy=True),
            "student_cents": price_in_cents(offer.student_price, round_legacy=True), "waiting": count,
        }
        for offer, name, address, count in query.order_by(Offer.id).all()
    ])


@offers.get("/api/map/venues")
def map_venues():
    venues = Venue.query.filter_by(approved=True).order_by(Venue.name, Venue.id).all()
    return jsonify([
        {"id": venue.id, "name": venue.name, "address": venue.address,
         "latitude": venue.latitude, "longitude": venue.longitude}
        for venue in venues
    ])


@offers.get("/api/menu-template")
def menu_template():
    return jsonify([
        {"title": title, "price_cents": cents, "description": description, "photo": photo}
        for title, cents, description, photo in STARTER_MENU
    ])


def venue_coordinates(data):
    latitude, longitude = data.get("latitude"), data.get("longitude")
    if latitude in (None, "") and longitude in (None, ""):
        return None, None
    try:
        if isinstance(latitude, bool) or isinstance(longitude, bool):
            raise ValueError
        latitude, longitude = float(latitude), float(longitude)
    except (TypeError, ValueError, OverflowError):
        abort(400, "Choose a valid location on the map.")
    if not -85 <= latitude <= 85 or not -180 <= longitude <= 180:
        abort(400, "Choose a valid location on the map.")
    return latitude, longitude


def meal_details(data, offer):
    description = data.get("description", offer.description if offer is not None else None) or ""
    if not isinstance(description, str) or len(description.strip()) > MAX_DESCRIPTION_LENGTH:
        abort(400, f"Description must be at most {MAX_DESCRIPTION_LENGTH} characters.")
    photo = data.get("photo", offer.photo if offer is not None else None) or None
    if photo is not None and (not isinstance(photo, str) or photo not in MEAL_PHOTOS):
        abort(400, "Choose one of the available meal photos.")
    return {"description": description.strip() or None, "photo": photo}


def offer_fields(data, offer=None):
    title = text_field(data, "title", "Meal name", 80) if "title" in data or offer is None else offer.title
    normal_input = data.get("normal_price", offer.normal_price if offer is not None else None)
    student_input = data.get("student_price", offer.student_price if offer is not None else None)
    normal = price_in_cents(normal_input)
    student = price_in_cents(student_input)
    if normal is None or student is None:
        abort(400, "Enter non-negative prices with at most two decimal places.")
    if student > normal:
        abort(400, "Student price must be between zero and the normal price.")
    return {"title": title, "normal_price": normal / 100, "student_price": student / 100,
            **meal_details(data, offer)}


def owned_offer(offer_id):
    offer = db.get_or_404(Offer, offer_id)
    if offer.venue.owner_id != current_user.id:
        abort(403, "You can only manage your own offers.")
    return offer


def has_outstanding_gifts(offer_id):
    return db.session.scalar(db.select(Gift.id).where(
        Gift.offer_id == offer_id, Gift.status.in_(OUTSTANDING_GIFT_STATUSES),
    ).limit(1)) is not None


@offers.post("/api/venues")
@require_roles("mekan")
def create_venue():
    data = request.get_json()
    latitude, longitude = venue_coordinates(data)
    venue = Venue(
        owner_id=current_user.id,
        name=text_field(data, "name", "Venue name", 80),
        address=text_field(data, "address", "Address", 200),
        latitude=latitude, longitude=longitude,
    )
    with write_transaction():
        db.session.add(venue)
        db.session.flush()
        add_starter_menu(venue.id)
    return jsonify(message="Venue added with a starter menu. It will appear to students and donors after admin approval.")


@offers.patch("/api/venues/<int:venue_id>/location")
@require_roles("mekan")
def update_location(venue_id):
    if venue_id > 2**63 - 1:
        abort(404, "Venue not found.")
    with write_transaction():
        venue = db.get_or_404(Venue, venue_id)
        if venue.owner_id != current_user.id:
            abort(403, "You can only manage your own venues.")
        venue.latitude, venue.longitude = venue_coordinates(request.get_json())
    return jsonify(message="Restaurant location updated.")


@offers.post("/api/offers")
@require_roles("mekan")
def create_offer():
    data = request.get_json()
    try:
        venue_id = int(str(data.get("venue_id")))
    except ValueError:
        abort(400, "Select a valid venue.")
    if not 0 < venue_id <= 2**63 - 1:
        abort(400, "Select a valid venue.")

    venue = db.get_or_404(Venue, venue_id)
    if venue.owner_id != current_user.id:
        abort(403, "You can only create offers for your own venues.")
    db.session.add(Offer(venue_id=venue.id, **offer_fields(data)))
    db.session.commit()
    return jsonify(message="Offer published." if venue.approved else "Offer saved. Your venue is awaiting approval.")


@offers.patch("/api/offers/<int:offer_id>")
@require_roles("mekan")
def edit_offer(offer_id):
    with write_transaction():
        offer = owned_offer(offer_id)
        data = request.get_json()
        if "venue_id" in data and str(data["venue_id"]) != str(offer.venue_id):
            abort(400, "An existing offer must stay at its original venue.")
        fields = offer_fields(data, offer)
        if fields["title"] != offer.title and has_outstanding_gifts(offer.id):
            abort(409, "Complete all gifted meals before changing this meal name.")
        for field, value in fields.items():
            setattr(offer, field, value)
    return jsonify(message="Offer updated.")


@offers.post("/api/offers/<int:offer_id>/deactivate")
@require_roles("mekan")
def deactivate_offer(offer_id):
    with write_transaction():
        offer = owned_offer(offer_id)
        expire_claims(utc_now())
        if has_outstanding_gifts(offer.id):
            abort(409, "Complete all reserved and available gifted meals before deactivating this offer.")
        offer.active = False
    return jsonify(message="Offer deactivated.")


@offers.post("/api/offers/<int:offer_id>/reactivate")
@require_roles("mekan")
def reactivate_offer(offer_id):
    with write_transaction():
        offer = owned_offer(offer_id)
        offer.active = True
        approved = offer.venue.approved
    return jsonify(message="Offer reactivated." if approved else "Offer reactivated and awaiting venue approval.")


@offers.get("/api/venue/offers")
@require_roles("mekan")
def venue_offers():
    refresh_expired_claims()
    own_offers = Offer.query.join(Venue).filter(Venue.owner_id == current_user.id).order_by(Offer.id.desc()).all()
    outstanding = dict(db.session.query(Gift.offer_id, db.func.count(Gift.id)).filter(
        Gift.offer_id.in_([offer.id for offer in own_offers]), Gift.status.in_(OUTSTANDING_GIFT_STATUSES),
    ).group_by(Gift.offer_id).all())
    return jsonify([
        {
            "id": offer.id, "title": offer.title, "venue": offer.venue.name, "approved": offer.venue.approved,
            "description": offer.description, "photo": offer.photo,
            "normal": offer.normal_price, "student": offer.student_price, "active": offer.active,
            "outstanding_gifts": outstanding.get(offer.id, 0),
        }
        for offer in own_offers
    ])


@offers.get("/api/venue/summary")
@require_roles("mekan")
def venue_summary():
    today = date.today()
    start, end = (
        datetime.combine(day, time.min).astimezone(UTC).replace(tzinfo=None)
        for day in (today, today + timedelta(days=1))
    )
    meal_title = db.func.coalesce(Claim.meal_title, Offer.title)
    deliveries = (
        db.session.query(Offer.id, meal_title, Venue.name, db.func.count(Claim.id))
        .join(Claim, Claim.offer_id == Offer.id).join(Venue, Venue.id == Offer.venue_id)
        .filter(
            Venue.owner_id == current_user.id, Claim.status == CLAIM_REDEEMED,
            Claim.redeemed_at >= start, Claim.redeemed_at < end,
        )
        .group_by(Offer.id, meal_title, Venue.name).order_by(Venue.name, meal_title, Offer.id).all()
    )
    return jsonify(
        date=today.isoformat(),
        total=sum(count for _, _, _, count in deliveries),
        offers=[
            {"id": offer_id, "title": title, "venue": venue, "count": count}
            for offer_id, title, venue, count in deliveries
        ],
    )
