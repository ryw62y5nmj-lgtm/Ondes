import unittest
from unittest.mock import AsyncMock, patch
from fastapi.testclient import TestClient
import main

class BillingTest(unittest.TestCase):
    def setUp(self):
        main.billing_cache=None
        self.client=TestClient(main.app)
        self.headers={"Authorization":"Bearer test"}
    def test_account_not_admin(self):
        with patch.object(main,"session_access",AsyncMock(return_value=({"id":"test"},{"active":True,"is_admin":False}))), patch.object(main,"modal_costs") as costs:
            self.assertEqual(self.client.get("/api/v2/admin/modal-billing",headers=self.headers).status_code,403)
            costs.assert_not_called()
    def test_admin_totals_and_cache(self):
        with patch.object(main,"session_access",AsyncMock(return_value=({"id":"test"},{"active":True,"is_admin":True}))), patch.object(main,"modal_costs",return_value=[12,6]) as costs, patch.object(main,"eur_rate",AsyncMock(return_value=(1.2,"2026-12-24"))):
            for _ in range(2):
                response=self.client.get("/api/v2/admin/modal-billing",headers=self.headers)
                self.assertEqual(response.status_code,200)
                self.assertEqual(response.json()["metered_eur"],10)
                self.assertEqual(response.json()["billed_eur"],5)
            costs.assert_called_once()
    def test_unavailable_no_invented_costs(self):
        with patch.object(main,"session_access",AsyncMock(return_value=({"id":"test"},{"active":True,"is_admin":True}))), patch.object(main,"modal_costs",side_effect=RuntimeError):
            self.assertEqual(self.client.get("/api/v2/admin/modal-billing",headers=self.headers).status_code,503)
