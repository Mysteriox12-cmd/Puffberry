import os
import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch
from uuid import uuid4
import server as core
from web import create_app


class HostedTests(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.db_patch = patch.object(core, 'DB', Path(self.tmp.name)/'orders.sqlite3')
        self.key_patch = patch.object(core, 'ADMIN_TOKEN', 'test-key-for-isolated-tests-only-12345')
        self.db_patch.start(); self.key_patch.start()
        with patch.dict(os.environ, {'CROISS_ALLOWED_ORIGINS':'https://mysteriox12-cmd.github.io'}):
            self.app = create_app()
        self.client = self.app.test_client()
        self.admin = {'Authorization':'Bearer '+core.ADMIN_TOKEN}
        self.origin = {'Origin':'https://mysteriox12-cmd.github.io'}

    def tearDown(self):
        self.db_patch.stop(); self.key_patch.stop(); self.tmp.cleanup()

    def place(self):
        headers = {**self.origin,'Idempotency-Key':str(uuid4()),'X-Order-Token':str(uuid4())}
        body = {'name':'Test Client','email':'client@example.test','method':'pickup','items':[{'id':'croissant','quantity':1},{'id':'tresse','quantity':1}]}
        response = self.client.post('/api/orders',json=body,headers=headers)
        self.assertEqual(response.status_code,201)
        return response.json, headers, body

    def test_customer_to_owner_and_payment(self):
        order, headers, body = self.place()
        self.assertEqual(order['total'],850)
        self.assertEqual(order['payment'],'due_pickup')
        self.assertTrue(order['id'].startswith('PB-'))
        retry=self.client.post('/api/orders',json=body,headers=headers)
        self.assertEqual(retry.json['id'],order['id'])
        self.assertEqual(self.client.get('/api/admin/orders').status_code,401)
        listing=self.client.get('/api/admin/orders',headers=self.admin).json['orders']
        self.assertEqual(len(listing),1)
        self.assertEqual(listing[0]['email'],'client@example.test')
        route='/api/admin/orders/'+order['id']
        for status in ['preparing','ready']:
            self.assertEqual(self.client.post(route,json={'status':status},headers=self.admin).status_code,200)
        self.assertEqual(self.client.post(route,json={'status':'completed'},headers=self.admin).status_code,400)
        self.assertEqual(self.client.post(route,json={'payment':'paid'},headers=self.admin).status_code,200)
        self.assertEqual(self.client.post(route,json={'status':'completed'},headers=self.admin).status_code,200)
        public=self.client.get('/api/orders/'+order['id'],headers=headers).json
        self.assertEqual(public['status'],'completed');self.assertNotIn('email',public)
        self.assertEqual(self.client.get('/api/orders/'+order['id']).status_code,404)

    def test_cross_origin_and_preflight(self):
        result=self.client.options('/api/orders',headers={**self.origin,'Access-Control-Request-Method':'POST','Access-Control-Request-Headers':'content-type,idempotency-key,x-order-token'})
        self.assertEqual(result.status_code,204)
        self.assertEqual(result.headers['Access-Control-Allow-Origin'],self.origin['Origin'])
        self.assertNotIn('Access-Control-Allow-Credentials',result.headers)
        for method in ['GET','POST','OPTIONS']:
            denied=self.client.open('/api/admin/orders',method=method,headers={'Origin':'https://other.example',**self.admin})
            self.assertEqual(denied.status_code,403)
            self.assertNotIn('Access-Control-Allow-Origin',denied.headers)

    def test_static_privacy_and_runtime_mode(self):
        for name in ['server.py','web.py','test_web.py','.admin-key','data/orders.sqlite3','requirements.txt']:
            for method in ['GET','HEAD']:
                self.assertEqual(self.client.open('/'+name,method=method).status_code,404)
        for page in ['/','/admin.html','/theme.js','/theme.css']:
            response = self.client.get(page)
            self.assertEqual(response.status_code,200)
            response.close()
        self.assertIn(b"mode:'server'",self.client.get('/site-config.js').data)
        self.assertEqual(self.client.get('/healthz').json,{'status':'ok'})

    def test_invalid_payload_and_persistence(self):
        self.assertEqual(self.client.post('/api/orders',json=[]).status_code,400)
        self.assertEqual(self.client.post('/api/orders',data='{}').status_code,400)
        self.assertEqual(self.client.post('/api/orders',data='x'*17000,content_type='application/json').status_code,413)
        order,_,_=self.place()
        restarted=create_app().test_client()
        self.assertEqual(restarted.get('/api/admin/orders',headers=self.admin).json['orders'][0]['id'],order['id'])

    def test_no_default_admin_key(self):
        with patch.object(core,'ADMIN_TOKEN',''):
            with self.assertRaises(RuntimeError):create_app()

if __name__=='__main__':unittest.main()
