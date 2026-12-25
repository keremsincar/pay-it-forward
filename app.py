import os
import secrets
from pathlib import Path

from flask import Flask, abort, jsonify, request
from werkzeug.exceptions import HTTPException

from auth import auth, create_admin, login
from claims import claims, refresh_expired_claims
from models import db, initialize_database
from offers import offers
from seed import seed_demo
from wallet import wallet


def local_secret(instance_path):
    directory = Path(instance_path)
    directory.mkdir(parents=True, exist_ok=True)
    path = directory / "secret_key"
    try:
        with open(path, "x", encoding="ascii") as file:
            file.write(secrets.token_hex(32))
    except FileExistsError:
        pass
    return path.read_text(encoding="ascii").strip()


def create_app(config=None):
    app = Flask(__name__)
    app.config.from_mapping(
        SECRET_KEY=os.environ.get("ASKIDA_SECRET_KEY"),
        SQLALCHEMY_DATABASE_URI=os.environ.get("ASKIDA_DATABASE_URI", "sqlite:///askida.db"),
    )
    if config:
        app.config.update(config)
    if not app.config["SECRET_KEY"]:
        app.config["SECRET_KEY"] = local_secret(app.instance_path)

    db.init_app(app)
    login.init_app(app)
    app.register_blueprint(auth)
    app.register_blueprint(offers)
    app.register_blueprint(claims)
    app.register_blueprint(wallet)
    app.cli.add_command(create_admin)
    app.cli.add_command(seed_demo)

    @app.before_request
    def require_json():
        # State-changing requests require JSON, preserving the existing CSRF protection.
        if request.method in {"POST", "PATCH"} and not isinstance(request.get_json(silent=True), dict):
            abort(400, "Send a JSON object with this request.")
        if request.endpoint in {"auth.me", "auth.log_in", "wallet.get_wallet", "wallet.top_up"}:
            refresh_expired_claims()

    @app.errorhandler(HTTPException)
    def api_error(error):
        if request.path.startswith("/api/"):
            return jsonify(error=error.description), error.code
        return error

    with app.app_context():
        initialize_database()

    return app


app = create_app()

if __name__ == "__main__":
    app.run(port=int(os.environ.get("PORT", 5000)), debug=os.environ.get("FLASK_DEBUG") == "1")
