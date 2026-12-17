import concurrent.futures
import importlib.util
import json
import tempfile
import threading
import unittest
from unittest.mock import patch
from pathlib import Path
from urllib.error import HTTPError
from urllib.request import Request, urlopen
from uuid import uuid4

spec = importlib.util.spec_from_file_location('server', Path(__file__).resolve().parent / 'server.py')
s = importlib.util.module_from_spec(spec)
spec.loader.exec_module(s)

class OrderTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.tmp = tempfile.TemporaryDirectory()
        s.DB = Path(cls.tmp.name) / 'orders.db'
        s.ADMIN_TOKEN = 'test-admin-token-not-a-production-secret'
        s.INTERAC = ''
        s.RECIPIENT = ''
        s.initialize()
        cls.server = s.ThreadingHTTPServer(('127.0.0.1', 0), s.Handler)
        cls.base = 'http://127.0.0.1:' + str(cls.server.server_port)
        cls.thread = threading.Thread(target=cls.server.serve_forever, daemon=True)
        cls.thread.start()

    @classmethod
    def tearDownClass(cls):
        cls.server.shutdown()
        cls.server.server_close()
        cls.thread.join()
        cls.tmp.cleanup()

    def setUp(self):
        with s.connect() as db:
            db.execute('DELETE FROM orders')

    def request(self, path, body=None, headers=None):
        payload = json.dumps(body).encode() if body is not None else None
        req = Request(self.base + path, data=payload, headers={'Content-Type':'application/json', **(headers or {})})
        try:
            response = urlopen(req)
        except HTTPError as e:
            response = e
        raw = response.read()
        return response.status, json.loads(raw) if 'application/json' in response.headers.get('Content-Type','') else raw

    def order(self, **overrides):
        body = {'name':'Test Client','email':'test@example.com','method':'pickup','items':[{'id':'croissant','quantity':2}],**overrides}
        key, token = str(uuid4()), str(uuid4())
        headers = {'Idempotency-Key':key,'X-Order-Token':token}
        code, data = self.request('/api/orders',body,headers)
        return code,data,headers,body

    def test_prices_are_authoritative(self):
        code,o,_,_ = self.order(total=1, items=[{'id':'croissant','quantity':2,'price':1}])
        self.assertEqual(code,201)
        self.assertEqual(o['total'],800)
        self.assertEqual(o['payment'],'due_pickup')

    def test_mixed_bundle_keeps_drink_price_and_private_allergies(self):
        items = [{'id':'croissant', 'formula':'B', 'drink':'latte', 'quantity':1, 'price':0},
                 {'id':'tresse', 'quantity':5}]
        allergies = {'known':['milk'], 'other':''}
        code, order, headers, body = self.order(items=items, allergies=allergies)
        self.assertEqual((code, order['total']), (201, 2300))
        self.assertNotIn('allergies', order)
        self.assertEqual(order['items'][0]['drinkName']['fr'], 'Café au lait de vache')
        listing = self.request('/api/admin/orders', headers={'Authorization':'Bearer '+s.ADMIN_TOKEN})[1]
        self.assertEqual(listing['orders'][0]['allergies'], allergies)
        self.assertEqual(self.request('/api/orders', body, headers)[0], 200)
        body['items'][0]['drink'] = 'water'
        self.assertEqual(self.request('/api/orders', body, headers)[0], 409)

    def test_bundle_boundaries_and_variant_validation(self):
        for quantity, total in ((5,2000),(6,2000),(7,2400),(12,4000)):
            with self.subTest(quantity=quantity):
                self.assertEqual(self.order(items=[{'id':'tresse','quantity':quantity}])[1]['total'],total)
        for changes in ({'formula':'A','drink':'latte'}, {'formula':'B'}, {'formula':'B','drink':'bad'},
                        {'formula':'C'}, {'drink':[]}):
            self.assertEqual(self.order(items=[{'id':'croissant','quantity':1,**changes}])[0],400)
        self.assertEqual(self.order(allergies={'known':['undefined']})[0],400)

    def test_retry_and_conflict(self):
        _,o,h,b = self.order()
        code,again = self.request('/api/orders',b,h)
        self.assertEqual((code,again['id']),(200,o['id']))
        b['name']='Changed'
        self.assertEqual(self.request('/api/orders',b,h)[0],409)
        with s.connect() as db:
            self.assertEqual(db.execute('SELECT count(*) FROM orders').fetchone()[0],1)

    def test_concurrent_retries_create_one(self):
        _,o,h,b = self.order()
        with concurrent.futures.ThreadPoolExecutor(max_workers=8) as pool:
            results=list(pool.map(lambda _:self.request('/api/orders',b,h),range(16)))
        self.assertTrue(all(code==200 and result['id']==o['id'] for code,result in results))

    def test_invalid_inputs(self):
        for items in [[],[{'id':'unknown','quantity':1}],[{'id':'croissant','quantity':-1}],[{'id':'croissant','quantity':True}],[{'id':'croissant','quantity':31}],[{'id':'croissant','quantity':1},{'id':'croissant','quantity':1}],[{'id':[],'quantity':1}]]:
            with self.subTest(items=items):self.assertEqual(self.order(items=items)[0],400)
        self.assertEqual(self.order(email='bad')[0],400)
        self.assertEqual(self.order(method='interac')[0],400)

    def test_privacy_and_origin(self):
        _,o,h,b=self.order()
        self.assertEqual(self.request('/api/orders/'+o['id'])[0],404)
        code,result=self.request('/api/orders/'+o['id'],headers={'X-Order-Token':h['X-Order-Token']})
        self.assertEqual(code,200)
        self.assertNotIn('email',result)
        self.assertNotIn('name',result)
        self.assertEqual(self.request('/api/admin/orders')[0],401)
        self.assertEqual(self.request('/api/orders',b,{**h,'Origin':'https://evil.example'})[0],403)
        for path in ['/server.py','/catalogue.json','/data/orders.sqlite3','/images/','/../server.py']:
            self.assertEqual(self.request(path)[0],404)

    def test_fifo_and_state_transitions(self):
        _,first,_,_=self.order()
        _,second,headers,_=self.order()
        self.assertEqual(second['position'],2)
        admin={'Authorization':'Bearer '+s.ADMIN_TOKEN}
        base='/api/admin/orders/'+first['id']
        self.assertEqual(self.request(base,{'status':'completed'},admin)[0],400)
        for status in ['preparing','ready']:
            self.assertEqual(self.request(base,{'status':status},admin)[0],200)
        self.assertEqual(self.request(base,{'status':'completed'},admin)[0],400)
        self.assertEqual(self.request(base,{'payment':'paid'},admin)[0],200)
        self.assertEqual(self.request(base,{'status':'completed'},admin)[0],200)
        code,current=self.request('/api/orders/'+second['id'],headers={'X-Order-Token':headers['X-Order-Token']})
        self.assertEqual(current['position'],1)
        self.assertEqual(self.request(base,{'status':'waiting'},admin)[0],400)

    def test_interac_never_auto_paid(self):
        s.INTERAC='demo@example.com';s.RECIPIENT='Test shop'
        try:
            code,order,_,_=self.order(method='interac')
            self.assertEqual(code,201)
            self.assertEqual(order['payment'],'pending_transfer')
        finally:s.INTERAC='';s.RECIPIENT=''

    def test_persistence(self):
        _,o,_,_=self.order()
        s.initialize()
        with s.connect() as db:self.assertIsNotNone(db.execute('SELECT * FROM orders WHERE id=?',(o['id'],)).fetchone())

    def test_translation_cache_and_no_customer_content(self):
        calls=[]
        def fake(endpoint,payload=None):
            calls.append((endpoint,payload))
            if endpoint=='/languages':return [{'code':'es','name':'Spanish'}]
            self.assertEqual(payload['source'],'en')
            self.assertNotIn('test@example.com',str(payload))
            return {'translatedText':['ES '+text for text in payload['q']]}
        with patch.object(s,'translation_request',side_effect=fake):
            result=s.translate_messages('es')
            self.assertEqual(result['cart'],'ES My basket')
            initial_count=len(calls)
            self.assertEqual(s.translate_messages('es'),result)
            self.assertEqual(len(calls),initial_count)
            with self.assertRaises(ValueError):s.translate_messages('../secret')

    def test_translation_unconfigured(self):
        with patch.object(s,'TRANSLATE_URL',''):
            self.assertEqual(self.request('/api/languages')[0],503)

    def test_static_pages(self):
        for page in ['/','/boutique.html','/vente.html','/paiement.html','/suivi.html','/admin.html','/app.js']:
            with self.subTest(page=page):self.assertEqual(self.request(page)[0],200)

if __name__=='__main__':unittest.main(verbosity=2)

