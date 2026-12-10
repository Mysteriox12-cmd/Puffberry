"""Puffberry WSGI application. Run behind HTTPS with a persistent SQLite volume."""
import os
import re
import hmac
import sqlite3
from urllib.parse import urlsplit
from flask import Flask, request, jsonify, send_from_directory, Response
from werkzeug.exceptions import HTTPException
import server as core


def create_app():
    app = Flask(__name__, static_folder=None)
    app.config['MAX_CONTENT_LENGTH'] = 16000
    origins = {x.strip().rstrip('/') for x in os.environ.get('CROISS_ALLOWED_ORIGINS', '').split(',') if x.strip()}
    # A public deployment must deliberately configure its management key.
    if len(core.ADMIN_TOKEN) < 32:
        raise RuntimeError('Set CROISS_ADMIN_TOKEN to a private random key of at least 32 characters.')
    core.initialize()

    def permitted_origin():
        origin = request.headers.get('Origin')
        return not origin or origin in origins or urlsplit(origin).netloc == request.host

    def admin():
        supplied = request.headers.get('Authorization', '')
        return hmac.compare_digest(supplied.encode(), ('Bearer ' + core.ADMIN_TOKEN).encode())

    def body():
        if request.mimetype != 'application/json':
            raise ValueError('invalid_request')
        return request.get_json()

    @app.before_request
    def check_origin():
        if request.path.startswith('/api/') and not permitted_origin():
            return jsonify(error='invalid_origin'), 403
        if request.method == 'OPTIONS':
            return Response(status=204)

    @app.after_request
    def headers(response):
        response.headers.update({'X-Content-Type-Options':'nosniff', 'X-Frame-Options':'DENY', 'Referrer-Policy':'no-referrer', 'Cache-Control':'no-store' if request.path.startswith('/api/') else 'no-cache'})
        origin = request.headers.get('Origin')
        if origin in origins:
            response.headers['Access-Control-Allow-Origin'] = origin
            response.headers['Vary'] = 'Origin'
            response.headers['Access-Control-Allow-Methods'] = 'GET, POST, OPTIONS'
            response.headers['Access-Control-Allow-Headers'] = 'Content-Type, Authorization, Idempotency-Key, X-Order-Token'
        return response

    @app.errorhandler(ValueError)
    def invalid(error):
        return jsonify(error=str(error)), 400

    @app.errorhandler(sqlite3.Error)
    def database_error(error):
        return jsonify(error='server_busy'), 503

    @app.errorhandler(HTTPException)
    def http_error(error):
        return jsonify(error='invalid_request' if error.code != 404 else 'not_found'), error.code

    @app.get('/healthz')
    def health():
        with core.connect() as db:
            db.execute('SELECT 1 FROM orders LIMIT 1')
        return jsonify(status='ok')

    @app.get('/api/catalogue')
    def catalogue():
        return jsonify(products=core.CATALOGUE, currency='CAD', demo_prices=True,
                       interac={'enabled':bool(core.INTERAC and core.RECIPIENT), 'email':core.INTERAC if core.RECIPIENT else '', 'recipient':core.RECIPIENT},
                       translation={'enabled':bool(core.TRANSLATE_URL)})

    @app.post('/api/orders')
    def place_order():
        code, result = core.create_order(body(), request.headers.get('Idempotency-Key',''), request.headers.get('X-Order-Token',''))
        return jsonify(result), code

    @app.get('/api/orders/<order_id>')
    def order(order_id):
        token = request.headers.get('X-Order-Token', '')
        with core.connect() as db:
            row = db.execute('SELECT * FROM orders WHERE id=?', (order_id,)).fetchone()
            if not row or not hmac.compare_digest(row['token'], core.digest(token)):
                return jsonify(error='order_not_found'), 404
            return jsonify(core.order_view(db, row))

    @app.get('/api/admin/orders')
    def orders():
        if not admin():
            return jsonify(error='unauthorized'), 401
        with core.connect() as db:
            rows = db.execute("SELECT * FROM orders ORDER BY CASE WHEN status IN ('waiting','preparing','ready') THEN 0 ELSE 1 END, seq ASC").fetchall()
            return jsonify(orders=[core.order_view(db, row, True) for row in rows])

    @app.post('/api/admin/orders/<order_id>')
    def change_order(order_id):
        if not admin():
            return jsonify(error='unauthorized'), 401
        code, result = core.change_order(order_id, body())
        return jsonify(result), code

    @app.get('/api/languages')
    def languages():
        try:
            return jsonify(languages=core.translation_request('/languages'))
        except (ValueError, OSError):
            return jsonify(error='translationFail'), 503

    @app.get('/api/translations/<language>')
    def translations(language):
        try:
            return jsonify(messages=core.translate_messages(language))
        except (ValueError, OSError, KeyError, TypeError):
            return jsonify(error='translationFail'), 503

    @app.get('/site-config.js')
    def config():
        return Response("window.CROISS_CONFIG=Object.freeze({mode:'server',apiBase:''});", mimetype='text/javascript')

    @app.get('/')
    @app.get('/<path:name>')
    def static(name='index.html'):
        if name == 'vente.html':
            name = 'boutique.html'
        allowed = {'index.html','boutique.html','paiement.html','suivi.html','admin.html','style.css','theme.css','theme.js','app.js','i18n.js','favicon.svg'}
        if name not in allowed and not re.fullmatch(r'(?:images/)?Croiss-Delice-\d{2}\.png', name):
            return jsonify(error='not_found'), 404
        return send_from_directory(core.PUBLIC, name)

    return app
