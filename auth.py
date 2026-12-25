import re
from functools import wraps
from time import monotonic

import click
from flask import Blueprint, abort, jsonify, request
from flask.cli import with_appcontext
from flask_login import LoginManager, current_user, login_required, login_user, logout_user
from sqlalchemy.exc import IntegrityError
from werkzeug.security import check_password_hash, generate_password_hash

from models import User, Venue, db

auth = Blueprint("auth", __name__)
login = LoginManager()
PUBLIC_ROLES = ("ogrenci", "mekan", "bagisci")
MIN_PASSWORD_LENGTH = 8
EMAIL_PATTERN = re.compile(r"[^@\s]+@[^@\s]+\.[^@\s.]+")
MAX_FAILED_LOGINS = 5
LOGIN_BLOCK_SECONDS = 5 * 60
# (email, IP address) -> times of recent failed logins. Resets when the server restarts.
failed_logins = {}


@login.user_loader
def load_user(user_id):
    return db.session.get(User, int(user_id))


def require_roles(*roles):
    def decorate(view):
        @login_required
        @wraps(view)
        def authorized(*args, **kwargs):
            if current_user.role not in roles:
                abort(403, "Your account does not have permission to do this.")
            return view(*args, **kwargs)

        return authorized

    return decorate


def text_field(data, key, label, max_length):
    value = data.get(key)
    if not isinstance(value, str) or not value.strip() or len(value.strip()) > max_length:
        abort(400, f"{label} is required and must be at most {max_length} characters.")
    return value.strip()


def create_user(name, email, password, role):
    user = User(name=name, email=email, role=role, password_hash=generate_password_hash(password))
    db.session.add(user)
    try:
        db.session.commit()
    except IntegrityError:
        db.session.rollback()
        raise
    return user


def me_json():
    if not current_user.is_authenticated:
        return jsonify(user=None)
    return jsonify(user={
        "id": current_user.id, "name": current_user.name, "email": current_user.email,
        "role": current_user.role, "balance_cents": current_user.balance_cents,
    })


@auth.get("/api/me")
def me():
    return me_json()


def is_student_email(email):
    local, separator, domain = email.rpartition("@")
    return bool(local and separator and "@" not in local
                and (domain == "edu.ba" or domain.endswith(".edu.ba")))


@auth.post("/api/register")
def register():
    data = request.get_json()
    role = data.get("role")
    if role not in PUBLIC_ROLES:
        abort(400, "Choose Student, Venue owner, or Donor.")

    name = text_field(data, "name", "Name", 80)
    email = text_field(data, "email", "Email", 120).lower()
    password = data.get("password")
    if not isinstance(password, str) or len(password) < MIN_PASSWORD_LENGTH:
        abort(400, f"Password must be at least {MIN_PASSWORD_LENGTH} characters.")
    if not EMAIL_PATTERN.fullmatch(email):
        abort(400, "Enter a valid email address.")
    if role == "ogrenci" and not is_student_email(email):
        abort(400, "Student registration requires a Bosnian university email ending in edu.ba.")

    try:
        user = create_user(name, email, password, role)
    except IntegrityError:
        abort(400, "This email is already registered. Sign in instead.")
    login_user(user)
    return me_json()


def recent_failures(key):
    cutoff = monotonic() - LOGIN_BLOCK_SECONDS
    recent = [moment for moment in failed_logins.get(key, []) if moment > cutoff]
    if recent:
        failed_logins[key] = recent
    else:
        failed_logins.pop(key, None)
    return recent


@auth.post("/api/login")
def log_in():
    data = request.get_json()
    email = text_field(data, "email", "Email", 120).lower()
    password = data.get("password")
    key = (email, request.remote_addr)
    if len(recent_failures(key)) >= MAX_FAILED_LOGINS:
        abort(429, "Too many failed sign in attempts. Try again in five minutes.")
    user = User.query.filter_by(email=email).first()
    if not isinstance(password, str) or not user or not check_password_hash(user.password_hash, password):
        failed_logins.setdefault(key, []).append(monotonic())
        abort(400, "The email or password is incorrect.")
    failed_logins.pop(key, None)
    if user.role == "ogrenci" and not is_student_email(user.email):
        abort(403, "Student sign in requires a Bosnian university email ending in edu.ba.")
    login_user(user)
    return me_json()


@auth.post("/api/logout")
def log_out():
    logout_user()
    return jsonify(message="")


@auth.get("/api/admin/venues")
@require_roles("admin")
def admin_venues():
    venues = (
        db.session.query(Venue, User.name, User.email).outerjoin(User, Venue.owner_id == User.id)
        .order_by(Venue.approved, Venue.name, Venue.id).all()
    )
    return jsonify([
        {
            "id": venue.id, "name": venue.name, "address": venue.address, "approved": venue.approved,
            "owner_name": owner_name, "owner_email": owner_email,
        }
        for venue, owner_name, owner_email in venues
    ])


@auth.post("/api/admin/venues/<int:venue_id>/approve")
@require_roles("admin")
def approve_venue(venue_id):
    venue = db.get_or_404(Venue, venue_id)
    name = venue.name
    venue.approved = True
    db.session.commit()
    return jsonify(message=f"{name} is approved.", venue={"id": venue_id, "approved": True})


@click.command("create-admin")
@click.option("--name", prompt="Name")
@click.option("--email", prompt="Email")
@click.password_option(confirmation_prompt=True)
@with_appcontext
def create_admin(name, email, password):
    """Create an administrator account."""
    name, email = name.strip(), email.strip().lower()
    if not name or len(name) > 80:
        raise click.ClickException("Name must be between 1 and 80 characters.")
    if "@" not in email or len(email) > 120:
        raise click.ClickException("Enter a valid email address with at most 120 characters.")
    if len(password) < MIN_PASSWORD_LENGTH:
        raise click.ClickException(f"Password must be at least {MIN_PASSWORD_LENGTH} characters.")
    try:
        create_user(name, email, password, "admin")
    except IntegrityError as error:
        raise click.ClickException("This email is already registered.") from error
    click.echo(f"Administrator created for {email}.")
