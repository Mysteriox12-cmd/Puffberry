#!/usr/bin/env python3
"""Puffberry — serveur local Python, SQLite, sans dépendance externe."""
import argparse
import hashlib
import hmac
import json
import os
import re
import secrets
import sqlite3
import time
import threading
from urllib.request import Request, urlopen
from urllib.error import URLError
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from urllib.parse import urlsplit

ROOT = Path(__file__).resolve().parent
PUBLIC = ROOT / 'public' if (ROOT / 'public').is_dir() else ROOT
CATALOGUE = json.loads((ROOT / 'catalogue.json').read_text())
PRODUCTS = {p['id']: p for p in CATALOGUE}
OFFERS = json.loads((ROOT / 'offres.json').read_text())
DRINKS = {d['id']: d for d in OFFERS['drinks']}
PUBLIC_FILES = {'index.html', 'boutique.html', 'produits.html', 'paiement.html', 'suivi.html',
                'admin.html', 'style.css', 'app.js', 'i18n.js', 'favicon.svg', 'theme.js', 'theme.css'}
PUBLIC_FILES.update(image.removeprefix('./') for p in CATALOGUE for image in p['images'])
DB = Path(os.environ.get('CROISS_DB', ROOT / 'data' / 'orders.sqlite3'))
ADMIN_TOKEN = os.environ.get('CROISS_ADMIN_TOKEN', '')
INTERAC = os.environ.get('CROISS_INTERAC_EMAIL', '')
RECIPIENT = os.environ.get('CROISS_INTERAC_NAME', '')
TRANSLATE_URL = os.environ.get('CROISS_TRANSLATE_URL', '').rstrip('/')
TRANSLATE_KEY = os.environ.get('CROISS_TRANSLATE_KEY', '')
TRANSLATION_LOCK = threading.Lock()
MESSAGES = json.loads((ROOT / 'messages.en.json').read_text())
ACTIVE = ('waiting', 'preparing', 'ready')
TRANSITIONS = {'waiting': ['preparing', 'cancelled'], 'preparing': ['ready', 'cancelled'], 'ready': ['completed', 'cancelled'], 'completed': [], 'cancelled': []}


def connect():
    db = sqlite3.connect(DB, timeout=10)
    db.row_factory = sqlite3.Row
    return db


def initialize():
    DB.parent.mkdir(parents=True, exist_ok=True)
    with connect() as db:
        db.execute('PRAGMA journal_mode=WAL')
        db.execute('BEGIN IMMEDIATE')
        db.execute('CREATE TABLE IF NOT EXISTS translations (language TEXT PRIMARY KEY, fingerprint TEXT NOT NULL, messages TEXT NOT NULL)')
        db.execute('''CREATE TABLE IF NOT EXISTS orders (
          seq INTEGER PRIMARY KEY AUTOINCREMENT, id TEXT UNIQUE NOT NULL,
          token TEXT NOT NULL, idem TEXT UNIQUE NOT NULL, fingerprint TEXT NOT NULL,
          created REAL NOT NULL, name TEXT NOT NULL, email TEXT NOT NULL,
          note TEXT NOT NULL, items TEXT NOT NULL, total INTEGER NOT NULL,
          method TEXT NOT NULL, payment TEXT NOT NULL, status TEXT NOT NULL DEFAULT 'waiting')''')
        columns = {row['name'] for row in db.execute('PRAGMA table_info(orders)')}
        if 'allergies' not in columns:
            db.execute("ALTER TABLE orders ADD COLUMN allergies TEXT NOT NULL DEFAULT '{}'")
    if DB.exists():
        os.chmod(DB, 0o600)


def digest(value):
    return hashlib.sha256(value.encode()).hexdigest()


def order_view(db, row, private=False):
    position = 0
    if row['status'] in ACTIVE:
        position = db.execute("SELECT count(*) FROM orders WHERE status IN ('waiting','preparing','ready') AND seq<=?", (row['seq'],)).fetchone()[0]
    result = {k: row[k] for k in ('id', 'created', 'total', 'method', 'payment', 'status')}
    result.update(items=json.loads(row['items']), position=position)
    if private:
        result.update(name=row['name'], email=row['email'], note=row['note'], allergies=json.loads(row['allergies']))
    return result


def public_catalogue():
    return {'products': CATALOGUE, 'offers': OFFERS, 'currency': 'CAD', 'demo_prices': True,
            'interac': {'enabled': bool(INTERAC and RECIPIENT), 'email': INTERAC if RECIPIENT else '',
                        'recipient': RECIPIENT}, 'translation': {'enabled': bool(TRANSLATE_URL)}}


def shared_allergies(value):
    if not isinstance(value, dict):
        raise ValueError('invalid_allergies')
    codes, other = value.get('known', []), value.get('other', '')
    accepted = OFFERS['allergens'] + OFFERS.get('otherAllergens', [])
    if (not isinstance(codes, list) or len(codes) > len(accepted)
            or any(not isinstance(code, str) or code not in accepted for code in codes)
            or not isinstance(other, str) or len(other) > 160):
        raise ValueError('invalid_allergies')
    return {'known': sorted(set(codes)), 'other': other.strip()} if codes or other.strip() else {}


def basket_total(items):
    bundle = OFFERS['bundle']
    eligible = sum(item['quantity'] for item in items if item['id'] in bundle['products'])
    regular = PRODUCTS[bundle['products'][0]]['price'] * bundle['quantity']
    discount = eligible // bundle['quantity'] * (regular - bundle['price'])
    return sum(item['price'] * item['quantity'] for item in items) - discount


def validate_order(body):
    if not isinstance(body, dict):
        raise ValueError('invalid_order')
    fields = {}
    for key, limit in [('name', 100), ('email', 200), ('note', 500)]:
        value = body.get(key, '')
        if not isinstance(value, str) or len(value) > limit:
            raise ValueError('invalid_customer')
        fields[key] = value.strip()
    if not fields['name'] or not re.fullmatch(r'[^\s@]+@[^\s@]+\.[^\s@]+', fields['email']):
        raise ValueError('invalid_customer')
    method = body.get('method')
    if method not in ('pickup', 'interac') or (method == 'interac' and not (INTERAC and RECIPIENT)):
        raise ValueError('invalid_method')
    items = body.get('items')
    if not isinstance(items, list) or not 1 <= len(items) <= 60:
        raise ValueError('invalid_cart')
    clean, seen, per_product = [], set(), {}
    for item in items:
        if not isinstance(item, dict):
            raise ValueError('invalid_cart')
        pid, qty = item.get('id'), item.get('quantity')
        if not isinstance(pid, str) or pid not in PRODUCTS or type(qty) is not int or not 1 <= qty <= 30:
            raise ValueError('invalid_cart')
        formula, drink_id = item.get('formula', 'A'), item.get('drink')
        if formula not in ('A', 'B') or (formula == 'A' and drink_id is not None):
            raise ValueError('invalid_cart')
        if formula == 'B' and (not isinstance(drink_id, str) or drink_id not in DRINKS):
            raise ValueError('invalid_cart')
        key = (pid, drink_id)
        if key in seen:
            raise ValueError('invalid_cart')
        seen.add(key)
        per_product[pid] = per_product.get(pid, 0) + qty
        product = PRODUCTS[pid]
        line = {'id': pid, 'name': product['name'], 'quantity': qty, 'formula': formula,
                'price': product['price']}
        if formula == 'B':
            drink = DRINKS[drink_id]
            line.update(drink=drink_id, drinkName=drink['name'], price=line['price'] + drink['price'])
        clean.append(line)
    if sum(per_product.values()) > 60 or max(per_product.values()) > 30:
        raise ValueError('cart_limit')
    clean.sort(key=lambda line: (line['id'], line.get('drink', '')))
    fields.update(items=clean, method=method, allergies=shared_allergies(body.get('allergies', {})))
    return fields


def translation_request(endpoint, payload=None):
    if not TRANSLATE_URL:
        raise ValueError('translationFail')
    data = json.dumps(payload).encode() if payload is not None else None
    request = Request(TRANSLATE_URL + endpoint, data=data, headers={'Content-Type': 'application/json'})
    with urlopen(request, timeout=30) as response:
        return json.load(response)


def translate_messages(language):
    if not re.fullmatch(r'[a-z]{2,3}(?:-[A-Za-z]{2,8})?', language):
        raise ValueError('translationFail')
    fingerprint = digest(json.dumps(MESSAGES, sort_keys=True))
    with TRANSLATION_LOCK:
        with connect() as db:
            cached = db.execute('SELECT * FROM translations WHERE language=? AND fingerprint=?', (language, fingerprint)).fetchone()
        if cached:
            return json.loads(cached['messages'])
        languages = translation_request('/languages')
        if language not in [item['code'] for item in languages]:
            raise ValueError('translationFail')
        result = {}
        entries = list(MESSAGES.items())
        for offset in range(0, len(entries), 20):
            batch = entries[offset:offset+20]
            payload = {'q': [v for _, v in batch], 'source': 'en', 'target': language, 'format': 'text'}
            if TRANSLATE_KEY:
                payload['api_key'] = TRANSLATE_KEY
            translated = translation_request('/translate', payload).get('translatedText')
            if not isinstance(translated, list) or len(translated) != len(batch) or not all(isinstance(v,str) for v in translated):
                raise ValueError('translationFail')
            result.update((key, text.replace('<','').replace('>','')) for (key,_),text in zip(batch,translated))
        with connect() as db:
            db.execute('INSERT OR REPLACE INTO translations VALUES (?,?,?)', (language, fingerprint, json.dumps(result)))
        return result




def order_choices(items):
    return sorted((item['id'], item.get('formula', 'A'), item.get('drink', ''), item['quantity']) for item in items)


def create_order(body, idem, token):
    fields = validate_order(body)
    if not re.fullmatch(r'[a-zA-Z0-9-]{20,100}', idem) or not re.fullmatch(r'[a-zA-Z0-9-]{20,100}', token):
        raise ValueError('invalid_request')
    fingerprint = digest(json.dumps(fields, sort_keys=True))
    with connect() as db:
        db.execute('BEGIN IMMEDIATE')
        existing = db.execute('SELECT * FROM orders WHERE idem=?', (idem,)).fetchone()
        if existing:
            # Compare customer choices, including for receipts created before formulas existed.
            matches = (all(existing[key] == fields[key] for key in ('name', 'email', 'note', 'method'))
                       and json.loads(existing['allergies']) == fields['allergies']
                       and order_choices(json.loads(existing['items'])) == order_choices(fields['items']))
            if not matches or not hmac.compare_digest(existing['token'], digest(token)):
                return 409, {'error': 'order_conflict'}
            return 200, order_view(db, existing)
        oid = 'PB-' + secrets.token_hex(4).upper()
        total = basket_total(fields['items'])
        payment = 'due_pickup' if fields['method'] == 'pickup' else 'pending_transfer'
        db.execute('''INSERT INTO orders(id,token,idem,fingerprint,created,name,email,note,items,total,method,payment,allergies)
                      VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?)''',
                   (oid, digest(token), idem, fingerprint, time.time(), fields['name'], fields['email'], fields['note'],
                    json.dumps(fields['items']), total, fields['method'], payment, json.dumps(fields['allergies'])))
        row = db.execute('SELECT * FROM orders WHERE id=?', (oid,)).fetchone()
        result = order_view(db, row)
    return 201, result


def change_order(oid, body):
    if not isinstance(body, dict):
        raise ValueError('invalid_request')
    with connect() as db:
        db.execute('BEGIN IMMEDIATE')
        row = db.execute('SELECT * FROM orders WHERE id=?', (oid,)).fetchone()
        if not row:
            return 404, {'error': 'order_not_found'}
        status, payment = body.get('status', row['status']), body.get('payment', row['payment'])
        if status != row['status'] and status not in TRANSITIONS[row['status']]:
            raise ValueError('invalid_transition')
        if payment != row['payment'] and not (payment == 'paid' and row['status'] != 'cancelled'):
            raise ValueError('invalid_payment')
        if status == 'completed' and payment != 'paid':
            raise ValueError('payment_required')
        db.execute('UPDATE orders SET status=?,payment=? WHERE id=?', (status, payment, oid))
        result = order_view(db, db.execute('SELECT * FROM orders WHERE id=?', (oid,)).fetchone(), True)
    return 200, result


class Handler(SimpleHTTPRequestHandler):
    def __init__(self, *args, **kwargs):
        super().__init__(*args, directory=str(PUBLIC), **kwargs)

    def log_message(self, format, *args):
        # Do not log customer URLs, private tokens or customer data.
        pass

    def end_headers(self):
        self.send_header('X-Content-Type-Options', 'nosniff')
        self.send_header('Referrer-Policy', 'no-referrer')
        self.send_header('X-Frame-Options', 'DENY')
        self.send_header('Cache-Control', 'no-store' if self.path.startswith('/api/') else 'no-cache')
        super().end_headers()

    def respond(self, code, payload):
        data = json.dumps(payload, ensure_ascii=False).encode()
        self.send_response(code)
        self.send_header('Content-Type', 'application/json; charset=utf-8')
        self.send_header('Content-Length', str(len(data)))
        self.end_headers()
        self.wfile.write(data)

    def read_body(self):
        try:
            length = int(self.headers.get('Content-Length', 0))
        except ValueError:
            raise ValueError('invalid_request')
        if not 0 < length <= 16000:
            raise ValueError('invalid_request')
        if self.headers.get('Content-Type', '').split(';')[0] != 'application/json':
            raise ValueError('invalid_request')
        try:
            return json.loads(self.rfile.read(length))
        except (ValueError, UnicodeDecodeError):
            raise ValueError('invalid_request')

    def same_origin(self):
        origin = self.headers.get('Origin')
        return not origin or urlsplit(origin).netloc == self.headers.get('Host')

    def admin(self):
        return bool(ADMIN_TOKEN) and hmac.compare_digest(self.headers.get('Authorization', ''), 'Bearer ' + ADMIN_TOKEN)

    def do_GET(self):
        path = urlsplit(self.path).path
        if path == '/site-config.js':
            data = b"window.CROISS_CONFIG = Object.freeze({mode: 'server', apiBase: ''});"
            self.send_response(200)
            self.send_header('Content-Type', 'text/javascript; charset=utf-8')
            self.send_header('Content-Length', str(len(data)))
            self.end_headers()
            self.wfile.write(data)
            return
        if path == '/api/catalogue':
            return self.respond(200, public_catalogue())
        if path == '/api/languages' or path.startswith('/api/translations/'):
            try:
                if path == '/api/languages':
                    return self.respond(200, {'languages': translation_request('/languages')})
                return self.respond(200, {'messages': translate_messages(path.rsplit('/', 1)[-1])})
            except (ValueError, OSError, URLError, KeyError, TypeError):
                return self.respond(503, {'error': 'translationFail'})
        if path == '/api/admin/orders':
            if not self.admin():
                return self.respond(401, {'error': 'unauthorized'})
            with connect() as db:
                rows = db.execute("SELECT * FROM orders ORDER BY CASE WHEN status IN ('waiting','preparing','ready') THEN 0 ELSE 1 END, seq ASC").fetchall()
                return self.respond(200, {'orders': [order_view(db, r, True) for r in rows]})
        if path.startswith('/api/orders/'):
            oid = path.rsplit('/', 1)[-1]
            token = self.headers.get('X-Order-Token', '')
            with connect() as db:
                row = db.execute('SELECT * FROM orders WHERE id=?', (oid,)).fetchone()
                if not row or not hmac.compare_digest(row['token'], digest(token)):
                    return self.respond(404, {'error': 'order_not_found'})
                return self.respond(200, order_view(db, row))
        if path.startswith('/api/'):
            return self.respond(404, {'error': 'not_found'})
        # Static allowlist: database, config, Python source and directory lists are never served.
        if path == '/vente.html':
            self.path = '/boutique.html'
        elif path != '/' and path.removeprefix('/') not in PUBLIC_FILES and not re.fullmatch(r'/(?:images/)?Croiss-Delice-\d{2}\.png', path):
            return self.respond(404, {'error': 'not_found'})
        return super().do_GET()

    def do_HEAD(self):
        self.send_error(405)

    def do_POST(self):
        if not self.same_origin():
            return self.respond(403, {'error': 'invalid_origin'})
        path = urlsplit(self.path).path
        try:
            if path == '/api/orders':
                body = self.read_body()
                return self.respond(*create_order(body, self.headers.get('Idempotency-Key', ''), self.headers.get('X-Order-Token', '')))
            if path.startswith('/api/admin/orders/'):
                if not self.admin():
                    return self.respond(401, {'error': 'unauthorized'})
                body = self.read_body()
                return self.respond(*change_order(path.rsplit('/', 1)[-1], body))
            return self.respond(404, {'error': 'not_found'})
        except ValueError as error:
            return self.respond(400, {'error': str(error)})
        except sqlite3.Error:
            return self.respond(503, {'error': 'server_busy'})


if __name__ == '__main__':
    parser = argparse.ArgumentParser()
    parser.add_argument('--port', type=int, default=int(os.environ.get('PORT', '5500')))
    parser.add_argument('--host', default='127.0.0.1')
    parser.add_argument('--strictPort', action='store_true', help=argparse.SUPPRESS)
    args = parser.parse_args()
    initialize()
    if not ADMIN_TOKEN:
        print('Gestion désactivée : définir CROISS_ADMIN_TOKEN pour accéder à /admin.html.')
    print(f"Puffberry : http://{args.host}:{args.port} — Ctrl+C pour arrêter.", flush=True)
    try:
        ThreadingHTTPServer((args.host, args.port), Handler).serve_forever()
    except KeyboardInterrupt:
        print('\nServeur arrêté.')

