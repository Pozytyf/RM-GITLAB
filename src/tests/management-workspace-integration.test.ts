import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { closeDatabase, getKnex, initTestDatabase } from '../server/db.ts';
import { createExpressApp } from '../server/app.ts';

let server: http.Server;
let baseUrl: string;

async function req(
  path: string,
  options: {
    method?: string;
    token?: string;
    body?: unknown;
    headers?: Record<string, string>;
  } = {},
) {
  const headers: Record<string, string> = {};
  if (options.body !== undefined) headers['Content-Type'] = 'application/json';
  if (options.token) headers.Authorization = `Bearer ${options.token}`;
  Object.assign(headers, options.headers || {});
  const response = await fetch(`${baseUrl}${path}`, {
    method: options.method || 'GET',
    headers,
    body: options.body !== undefined ? JSON.stringify(options.body) : undefined,
  });
  const text = await response.text();
  let data: Record<string, unknown> = {};
  try {
    data = JSON.parse(text) as Record<string, unknown>;
  } catch {
    data = { rawText: text };
  }
  return { status: response.status, data };
}

let prevEncryptionKey: string | undefined;

test.before(async () => {
  prevEncryptionKey = process.env.APP_ENCRYPTION_KEY;
  process.env.APP_ENCRYPTION_KEY =
    '0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef';
  await initTestDatabase(':memory:');
  server = http.createServer(createExpressApp());
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const address = server.address() as { port: number };
  baseUrl = `http://127.0.0.1:${address.port}`;
});

test.after(async () => {
  await closeDatabase();
  await new Promise<void>((resolve) => server.close(() => resolve()));
  if (prevEncryptionKey === undefined) {
    delete process.env.APP_ENCRYPTION_KEY;
  } else {
    process.env.APP_ENCRYPTION_KEY = prevEncryptionKey;
  }
});

async function loginAs(email: string, password = 'RestoMax2026!') {
  const res = await req('/api/auth/login', {
    method: 'POST',
    body: { email, password },
  });
  assert.equal(res.status, 200, `Login failed for ${email}: ${JSON.stringify(res.data)}`);
  return String(res.data.token);
}

test('1. Treasury default wallets, manual movement, inter-account transfer & SYSCOHADA TR posting', async () => {
  const token = await loginAs('proprietaire@lesillage.ci');

  const initRes = await req('/api/restaurant/management/treasury', { token });
  assert.equal(initRes.status, 200);
  const accounts = initRes.data.accounts as Array<{
    id: string;
    code: string;
    balanceXof: number;
    syscohadaCode: string;
  }>;
  const codes = accounts.map((a) => a.code);
  assert.ok(codes.includes('CASH_MAIN'));
  assert.ok(codes.includes('SAFE'));
  assert.ok(codes.includes('BANK_MAIN'));
  assert.ok(codes.includes('MOBILE_MONEY'));

  const cashAcc = accounts.find((a) => a.code === 'CASH_MAIN')!;
  const safeAcc = accounts.find((a) => a.code === 'SAFE')!;
  const cashBefore = cashAcc.balanceXof;
  const safeBefore = safeAcc.balanceXof;

  const manualIn = await req('/api/restaurant/management/treasury/movements', {
    method: 'POST',
    token,
    body: {
      treasuryAccountId: cashAcc.id,
      direction: 'IN',
      amountXof: 50000,
      category: 'MANUAL',
      label: 'Apport fonds de caisse test',
      reference: 'MAN-001',
    },
  });
  assert.equal(manualIn.status, 201);

  const transferRes = await req('/api/restaurant/management/treasury/transfer', {
    method: 'POST',
    token,
    body: {
      fromAccountId: cashAcc.id,
      toAccountId: safeAcc.id,
      amountXof: 20000,
      reference: 'VIR-TEST-01',
      notes: 'Remise au coffre',
    },
  });
  assert.equal(transferRes.status, 201);
  const transferPairId = String(transferRes.data.transferPairId);

  const afterRes = await req('/api/restaurant/management/treasury', { token });
  assert.equal(afterRes.status, 200);
  const afterAccounts = afterRes.data.accounts as Array<{ id: string; balanceXof: number }>;
  const cashAfter = afterAccounts.find((a) => a.id === cashAcc.id)!.balanceXof;
  const safeAfter = afterAccounts.find((a) => a.id === safeAcc.id)!.balanceXof;
  assert.equal(cashAfter, cashBefore + 50000 - 20000);
  assert.equal(safeAfter, safeBefore + 20000);

  const db = getKnex();
  const trEntry = (await db('accounting_entries')
    .where({ source_type: 'TREASURY_TRANSFER', source_id: transferPairId })
    .first()) as { id: string; journal_code: string; total_debit_xof: number; total_credit_xof: number } | undefined;
  assert.ok(trEntry, 'Expected SYSCOHADA TR entry for treasury transfer');
  assert.equal(trEntry.journal_code, 'TR');
  assert.equal(Number(trEntry.total_debit_xof), 20000);
  assert.equal(Number(trEntry.total_credit_xof), 20000);
});

test('2. POS order -> split payment (CASH + WAVE) -> auto Treasury IN & SYSCOHADA -> refund -> Treasury OUT', async () => {
  const token = await loginAs('proprietaire@lesillage.ci');

  const menuRes = await req('/api/restaurant/menu', { token });
  assert.equal(menuRes.status, 200);
  const items = menuRes.data.items as Array<{ id: string; priceXof: number; available: boolean }>;
  const dish = items.find((i) => i.available && i.priceXof >= 1000) || items[0];
  assert.ok(dish);

  const treasBeforeRes = await req('/api/restaurant/management/treasury', { token });
  const accBefore = treasBeforeRes.data.accounts as Array<{ code: string; balanceXof: number }>;
  const cashBefore = accBefore.find((a) => a.code === 'CASH_MAIN')!.balanceXof;
  const momoBefore = accBefore.find((a) => a.code === 'MOBILE_MONEY')!.balanceXof;

  const orderRes = await req('/api/restaurant/orders', {
    method: 'POST',
    token,
    body: {
      orderType: 'TAKEAWAY',
      customerName: 'Client Integration POS',
      items: [{ menuItemId: dish.id, quantity: 2 }],
    },
  });
  assert.equal(orderRes.status, 201);
  const createdOrder = orderRes.data.order as { id: string; totalXof: number };
  const orderId = String(createdOrder.id);
  const totalXof = Number(createdOrder.totalXof);
  assert.ok(totalXof > 0);

  const cashPart = Math.floor(totalXof / 2);
  const wavePart = totalXof - cashPart;

  const payRes = await req(`/api/restaurant/orders/${orderId}/pay`, {
    method: 'POST',
    token,
    body: {
      payments: [
        { method: 'CASH', amountXof: cashPart },
        { method: 'WAVE', amountXof: wavePart },
      ],
    },
  });
  assert.equal(payRes.status, 201);

  const treasAfterPayRes = await req('/api/restaurant/management/treasury', { token });
  const accAfterPay = treasAfterPayRes.data.accounts as Array<{ code: string; balanceXof: number }>;
  assert.equal(
    accAfterPay.find((a) => a.code === 'CASH_MAIN')!.balanceXof,
    cashBefore + cashPart,
  );
  assert.equal(
    accAfterPay.find((a) => a.code === 'MOBILE_MONEY')!.balanceXof,
    momoBefore + wavePart,
  );

  // Verify automatic SYSCOHADA order/payment journal entries
  const db = getKnex();
  const orderAccEntry = await db('accounting_entries')
    .where({ source_type: 'ORDER', source_id: orderId })
    .first();
  assert.ok(orderAccEntry, 'POS order payment must auto-post ORDER accounting entry');

  const paymentsRows = (await db('payments')
    .select('id', 'method', 'amount_xof')
    .where({ order_id: orderId })) as Array<{ id: string; method: string; amount_xof: number }>;
  assert.equal(paymentsRows.length, 2);

  const cashPayment = paymentsRows.find((p) => p.method === 'CASH')!;
  const refundRes = await req(`/api/restaurant/payments/${cashPayment.id}/refund`, {
    method: 'POST',
    token,
    body: { amountXof: cashPart, reason: 'Erreur encaissement test' },
  });
  assert.equal(refundRes.status, 200);

  const treasAfterRefundRes = await req('/api/restaurant/management/treasury', { token });
  const accAfterRefund = treasAfterRefundRes.data.accounts as Array<{ code: string; balanceXof: number }>;
  assert.equal(
    accAfterRefund.find((a) => a.code === 'CASH_MAIN')!.balanceXof,
    cashBefore,
  );
});

test('3. Structured Expense: PAID debits selected wallet immediately; PENDING waits until PAID', async () => {
  const token = await loginAs('proprietaire@lesillage.ci');

  const treasBefore = await req('/api/restaurant/management/treasury', { token });
  const bankAcc = (treasBefore.data.accounts as Array<{ id: string; code: string; balanceXof: number }>).find(
    (a) => a.code === 'BANK_MAIN',
  )!;
  const bankBefore = bankAcc.balanceXof;

  const today = new Date().toISOString().slice(0, 10);

  // 1) Immediate PAID FIXED expense from BANK_MAIN
  const expPaidRes = await req('/api/restaurant/expenses', {
    method: 'POST',
    token,
    body: {
      category: 'Loyer',
      description: 'Loyer salle principale test',
      amountXof: 120000,
      expenseDate: today,
      treasuryAccountId: bankAcc.id,
      paymentMethod: 'CARD',
      chargeType: 'FIXED',
      status: 'PAID',
      reference: 'LOY-TEST',
    },
  });
  assert.equal(expPaidRes.status, 201);
  const expPaidId = String(expPaidRes.data.id);

  // 2) PENDING VARIABLE expense from BANK_MAIN -> should NOT debit yet
  const expPendingRes = await req('/api/restaurant/expenses', {
    method: 'POST',
    token,
    body: {
      category: 'Énergie & Eau',
      description: 'Facture CIE en attente',
      amountXof: 35000,
      expenseDate: today,
      treasuryAccountId: bankAcc.id,
      paymentMethod: 'CARD',
      chargeType: 'VARIABLE',
      status: 'PENDING',
    },
  });
  assert.equal(expPendingRes.status, 201);
  const expPendingId = String(expPendingRes.data.id);

  const treasMid = await req('/api/restaurant/management/treasury', { token });
  const bankMid = (treasMid.data.accounts as Array<{ id: string; balanceXof: number }>).find(
    (a) => a.id === bankAcc.id,
  )!.balanceXof;
  assert.equal(bankMid, bankBefore - 120000);

  // Verify immediate accounting entry for paid expense
  const db = getKnex();
  const expAcc = await db('accounting_entries')
    .where({ source_type: 'EXPENSE', source_id: expPaidId })
    .first();
  assert.ok(expAcc, 'Paid expense must auto-post accounting entry');

  // Now mark pending expense as PAID -> debits BANK_MAIN
  const patchPaidRes = await req(`/api/restaurant/expenses/${expPendingId}`, {
    method: 'PATCH',
    token,
    body: { status: 'PAID' },
  });
  assert.equal(patchPaidRes.status, 200);

  const treasAfter = await req('/api/restaurant/management/treasury', { token });
  const bankAfter = (treasAfter.data.accounts as Array<{ id: string; balanceXof: number }>).find(
    (a) => a.id === bankAcc.id,
  )!.balanceXof;
  assert.equal(bankAfter, bankBefore - 120000 - 35000);
});

test('4. Supplier + Purchase Order RECEIVED -> stock & payables updated -> Supplier Payment -> Treasury & SYSCOHADA', async () => {
  const token = await loginAs('proprietaire@lesillage.ci');

  const stockCreate = await req('/api/restaurant/stocks', {
    method: 'POST',
    token,
    body: {
      name: 'Huile végétale test intégration',
      unit: 'L',
      quantity: 5,
      minThreshold: 2,
      unitCostXof: 1200,
      supplierName: 'Marché Pro CI',
    },
  });
  assert.equal(stockCreate.status, 201);
  const stockId = String(stockCreate.data.id);

  const supCreate = await req('/api/restaurant/management/suppliers', {
    method: 'POST',
    token,
    body: {
      name: 'Marché Pro CI',
      contactName: 'Koffi Yao',
      phone: '+2250708091011',
      category: 'ALIMENTAIRE',
      paymentTermsDays: 30,
    },
  });
  assert.equal(supCreate.status, 201);
  const supplierId = String((supCreate.data.supplier as { id: string }).id);

  const poCreate = await req('/api/restaurant/purchase-orders', {
    method: 'POST',
    token,
    body: {
      supplierId,
      supplierName: 'Marché Pro CI',
      status: 'ORDERED',
      items: [{ stockId, quantity: 10, unitCostXof: 1200 }],
    },
  });
  assert.equal(poCreate.status, 201);
  const poObj = poCreate.data.purchaseOrder as { id: string };
  const poId = String(poObj.id);

  // Receive PO -> stock increases by 10, payables increase by 12,000, accounting 601 -> 401
  const poReceive = await req(`/api/restaurant/purchase-orders/${poId}/status`, {
    method: 'PATCH',
    token,
    body: { status: 'RECEIVED' },
  });
  assert.equal(poReceive.status, 200);

  const stocksAfter = await req('/api/restaurant/stocks', { token });
  const updatedStock = (stocksAfter.data.stocks as Array<{ id: string; quantity: number }>).find(
    (s) => s.id === stockId,
  )!;
  assert.equal(updatedStock.quantity, 15);

  const supListBeforePay = await req('/api/restaurant/management/suppliers', { token });
  assert.equal(supListBeforePay.status, 200);
  const unpaidPos = supListBeforePay.data.unpaidPurchaseOrders as Array<{
    id: string;
    remainingXof: number;
  }>;
  const targetUnpaid = unpaidPos.find((p) => p.id === poId);
  assert.ok(targetUnpaid);
  assert.equal(targetUnpaid.remainingXof, 12000);

  const treasBefore = await req('/api/restaurant/management/treasury', { token });
  const cashAcc = (treasBefore.data.accounts as Array<{ id: string; code: string; balanceXof: number }>).find(
    (a) => a.code === 'CASH_MAIN',
  )!;

  const paySupRes = await req('/api/restaurant/management/suppliers/payments', {
    method: 'POST',
    token,
    body: {
      purchaseOrderId: poId,
      supplierId,
      treasuryAccountId: cashAcc.id,
      paymentMethod: 'CASH',
      amountXof: 12000,
      reference: 'REG-MP-01',
    },
  });
  assert.equal(paySupRes.status, 201);
  const spId = String(paySupRes.data.id);

  const supListAfterPay = await req('/api/restaurant/management/suppliers', { token });
  assert.ok(
    !(supListAfterPay.data.unpaidPurchaseOrders as Array<{ id: string }>).some((p) => p.id === poId),
  );

  const treasAfter = await req('/api/restaurant/management/treasury', { token });
  const cashAfter = (treasAfter.data.accounts as Array<{ id: string; balanceXof: number }>).find(
    (a) => a.id === cashAcc.id,
  )!.balanceXof;
  assert.equal(cashAfter, cashAcc.balanceXof - 12000);

  const db = getKnex();
  const poEntry = await db('accounting_entries')
    .where({ source_type: 'PURCHASE_ORDER', source_id: poId })
    .first();
  assert.ok(poEntry, 'Received PO must auto-post PURCHASE_ORDER accounting entry');
  const spEntry = await db('accounting_entries')
    .where({ source_type: 'SUPPLIER_PAYMENT', source_id: spId })
    .first();
  assert.ok(spEntry, 'Supplier payment must auto-post SUPPLIER_PAYMENT accounting entry');
});

test('5. Payroll: staff compensation + clock-in/out -> generate payroll -> pay -> Treasury & SYSCOHADA 661', async () => {
  const token = await loginAs('proprietaire@lesillage.ci');

  const staffRes = await req('/api/restaurant/staff', { token });
  assert.equal(staffRes.status, 200);
  const members = staffRes.data.staff as Array<{
    id: string;
    user_id?: string;
    userId?: string;
    role: string;
    status: string;
  }>;
  const waiter = members.find((m) => m.role === 'WAITER' && m.status === 'ACTIVE')!;
  assert.ok(waiter);
  const waiterUserId = String(waiter.user_id || waiter.userId);

  // Set waiter PIN & compensation
  const compUpdate = await req(`/api/restaurant/staff/${waiter.id}`, {
    method: 'PATCH',
    token,
    body: {
      pin: '4321',
      employmentType: 'HYBRID',
      baseSalaryXof: 80000,
      hourlyRateXof: 1500,
      defaultBonusXof: 10000,
    },
  });
  assert.equal(compUpdate.status, 200);

  // Clock IN and OUT via PIN endpoint (or insert completed clock duration to test exact hours calc)
  const clockIn = await req('/api/restaurant/shifts/clock', {
    method: 'POST',
    token,
    body: { userId: waiterUserId, pin: '4321', action: 'IN' },
  });
  assert.equal(clockIn.status, 200);

  const clockOut = await req('/api/restaurant/shifts/clock', {
    method: 'POST',
    token,
    body: { userId: waiterUserId, pin: '4321', action: 'OUT' },
  });
  assert.equal(clockOut.status, 200);

  const currentMonth = new Date().toISOString().slice(0, 7);
  const genRes = await req('/api/restaurant/management/payroll/generate', {
    method: 'POST',
    token,
    body: { periodMonth: currentMonth },
  });
  assert.equal(genRes.status, 200);
  assert.ok(Number(genRes.data.generatedCount) >= 1);

  const payrollList = await req(`/api/restaurant/management/payroll?periodMonth=${currentMonth}`, {
    token,
  });
  assert.equal(payrollList.status, 200);
  const entries = payrollList.data.entries as Array<{
    id: string;
    userId: string;
    baseAmountXof: number;
    bonusXof: number;
    netAmountXof: number;
    status: string;
  }>;
  const waiterEntry = entries.find((e) => e.userId === waiterUserId)!;
  assert.ok(waiterEntry);
  assert.equal(waiterEntry.baseAmountXof, 80000);
  assert.equal(waiterEntry.bonusXof, 10000);
  assert.ok(waiterEntry.netAmountXof >= 90000);

  const treasBefore = await req('/api/restaurant/management/treasury', { token });
  const cashAcc = (treasBefore.data.accounts as Array<{ id: string; code: string; balanceXof: number }>).find(
    (a) => a.code === 'CASH_MAIN',
  )!;

  const payRes = await req(`/api/restaurant/management/payroll/${waiterEntry.id}/pay`, {
    method: 'POST',
    token,
    body: { treasuryAccountId: cashAcc.id, paymentMethod: 'CASH' },
  });
  assert.equal(payRes.status, 200);

  const treasAfter = await req('/api/restaurant/management/treasury', { token });
  const cashAfter = (treasAfter.data.accounts as Array<{ id: string; balanceXof: number }>).find(
    (a) => a.id === cashAcc.id,
  )!.balanceXof;
  assert.equal(cashAfter, cashAcc.balanceXof - waiterEntry.netAmountXof);

  const db = getKnex();
  const payrollAcc = await db('accounting_entries')
    .where({ source_type: 'PAYROLL', source_id: waiterEntry.id })
    .first();
  assert.ok(payrollAcc, 'Paid payroll entry must auto-post PAYROLL accounting entry');
});

test('6. Customer credits: limit enforcement (409), CHARGE (411->701), REPAYMENT -> Treasury IN & balance 0', async () => {
  const token = await loginAs('proprietaire@lesillage.ci');

  const custRes = await req('/api/restaurant/customers', {
    method: 'POST',
    token,
    body: {
      fullName: 'VIP Entreprise Abidjan',
      phone: '+2250102030405',
      creditLimitXof: 25000,
    },
  });
  assert.equal(custRes.status, 201);
  const customerId = String(custRes.data.id);

  // Update credit limit to 30000
  const limitRes = await req(`/api/restaurant/management/customer-credits/${customerId}/limit`, {
    method: 'PATCH',
    token,
    body: { creditLimitXof: 30000 },
  });
  assert.equal(limitRes.status, 200);

  // Attempt charge over limit (35000 > 30000) -> 409 Conflict
  const overLimitRes = await req(
    `/api/restaurant/management/customer-credits/${customerId}/transactions`,
    {
      method: 'POST',
      token,
      body: { txType: 'CHARGE', amountXof: 35000, notes: 'Dépassement test' },
    },
  );
  assert.equal(overLimitRes.status, 409);

  // Charge 25000 within limit
  const chargeRes = await req(
    `/api/restaurant/management/customer-credits/${customerId}/transactions`,
    {
      method: 'POST',
      token,
      body: { txType: 'CHARGE', amountXof: 25000, reference: 'ARD-01', notes: 'Déjeuner équipe' },
    },
  );
  assert.equal(chargeRes.status, 201);
  assert.equal(chargeRes.data.balanceAfterXof, 25000);
  const chargeTxId = String(chargeRes.data.id);

  const treasBefore = await req('/api/restaurant/management/treasury', { token });
  const momoAcc = (treasBefore.data.accounts as Array<{ id: string; code: string; balanceXof: number }>).find(
    (a) => a.code === 'MOBILE_MONEY',
  )!;

  // Repay 25000 via WAVE into MOBILE_MONEY
  const repayRes = await req(
    `/api/restaurant/management/customer-credits/${customerId}/transactions`,
    {
      method: 'POST',
      token,
      body: {
        txType: 'REPAYMENT',
        amountXof: 25000,
        treasuryAccountId: momoAcc.id,
        paymentMethod: 'WAVE',
        reference: 'REG-ARD-01',
      },
    },
  );
  assert.equal(repayRes.status, 201);
  assert.equal(repayRes.data.balanceAfterXof, 0);
  const repayTxId = String(repayRes.data.id);

  const treasAfter = await req('/api/restaurant/management/treasury', { token });
  const momoAfter = (treasAfter.data.accounts as Array<{ id: string; balanceXof: number }>).find(
    (a) => a.id === momoAcc.id,
  )!.balanceXof;
  assert.equal(momoAfter, momoAcc.balanceXof + 25000);

  const db = getKnex();
  const chargeAcc = await db('accounting_entries')
    .where({ source_type: 'CUSTOMER_CREDIT_TX', source_id: chargeTxId })
    .first();
  assert.ok(chargeAcc, 'Customer credit CHARGE must auto-post CUSTOMER_CREDIT_TX accounting entry');
  const repayAcc = await db('accounting_entries')
    .where({ source_type: 'CUSTOMER_CREDIT_TX', source_id: repayTxId })
    .first();
  assert.ok(repayAcc, 'Customer credit REPAYMENT must auto-post CUSTOMER_CREDIT_TX accounting entry');
});

test('7. Overview, profitability metrics, automated anomaly controls & financial settings', async () => {
  const token = await loginAs('proprietaire@lesillage.ci');

  // Create customer credit near limit (95% of 10000) to trigger CUSTOMER_CREDIT anomaly
  const cAno = await req('/api/restaurant/customers', {
    method: 'POST',
    token,
    body: {
      fullName: 'Client Anomalie Plafond',
      phone: '+2250777889900',
      creditLimitXof: 10000,
    },
  });
  assert.equal(cAno.status, 201);
  await req(
    `/api/restaurant/management/customer-credits/${String(cAno.data.id)}/transactions`,
    {
      method: 'POST',
      token,
      body: { txType: 'CHARGE', amountXof: 9500, notes: 'Proche plafond' },
    },
  );

  const controlsRes = await req('/api/restaurant/management/controls', { token });
  assert.equal(controlsRes.status, 200);
  const anomalies = controlsRes.data.anomalies as Array<{ category: string; severity: string }>;
  assert.ok(Array.isArray(anomalies));
  assert.ok(anomalies.some((a) => a.category === 'CUSTOMER_CREDIT'));

  const settingsRes = await req('/api/restaurant/management/settings', { token });
  assert.equal(settingsRes.status, 200);
  assert.ok(settingsRes.data.settings);

  const patchSettingsRes = await req('/api/restaurant/management/settings', {
    method: 'PATCH',
    token,
    body: {
      autoAccountingSync: true,
      cashVarianceToleranceXof: 3000,
      defaultCustomerCreditLimitXof: 75000,
      defaultSupplierTermsDays: 20,
      payrollOvertimeMultiplier: 1.5,
      fiscalYearStartMonth: 1,
      taxRatePercent: 18,
      serviceFeePercent: 0,
    },
  });
  assert.equal(patchSettingsRes.status, 200);
  const savedSettings = patchSettingsRes.data.settings as {
    cashVarianceToleranceXof: number;
    defaultCustomerCreditLimitXof: number;
    payrollOvertimeMultiplier: number;
  };
  assert.equal(savedSettings.cashVarianceToleranceXof, 3000);
  assert.equal(savedSettings.defaultCustomerCreditLimitXof, 75000);
  assert.equal(savedSettings.payrollOvertimeMultiplier, 1.5);

  const overviewRes = await req('/api/restaurant/management/overview', { token });
  assert.equal(overviewRes.status, 200);
  const profit = overviewRes.data.profitability as {
    grossSalesXof: number;
    netSalesXof: number;
    grossMarginXof: number;
    operatingExpensesXof: number;
    payrollCostXof: number;
    netOperatingProfitXof: number;
  };
  assert.equal(typeof profit.grossSalesXof, 'number');
  assert.equal(typeof profit.operatingExpensesXof, 'number');
  assert.equal(typeof profit.payrollCostXof, 'number');
  assert.equal(typeof profit.netOperatingProfitXof, 'number');
  assert.equal(typeof overviewRes.data.treasuryTotalXof, 'number');
  assert.ok(profit.payrollCostXof > 0);
});

test('8. Strict RBAC & cross-tenant isolation on /management/*', async () => {
  const waiterToken = await loginAs('serveur@lesillage.ci');
  const cashierToken = await loginAs('caisse@lesillage.ci');
  const ownerToken = await loginAs('proprietaire@lesillage.ci');

  // WAITER and CASHIER must be denied 403 on financial overview, treasury & settings
  for (const deniedToken of [waiterToken, cashierToken]) {
    const ov = await req('/api/restaurant/management/overview', { token: deniedToken });
    assert.equal(ov.status, 403);
    const tr = await req('/api/restaurant/management/treasury', { token: deniedToken });
    assert.equal(tr.status, 403);
    const st = await req('/api/restaurant/management/settings', {
      method: 'PATCH',
      token: deniedToken,
      body: { cashVarianceToleranceXof: 99999 },
    });
    assert.equal(st.status, 403);
  }

  // Register a second isolated restaurant and attempt cross-tenant access to Le Sillage's treasury account
  const reg2 = await req('/api/auth/register-restaurant', {
    method: 'POST',
    body: {
      restaurantName: 'Maquis Isolé Test',
      city: 'Abidjan',
      ownerName: 'Gérant Isolé',
      email: `isole-${Date.now()}@test.ci`,
      password: 'Password123!',
      planCode: 'ESSENTIEL',
    },
  });
  assert.equal(reg2.status, 201);
  const tenant2Token = String(reg2.data.token);

  const ownerTreas = await req('/api/restaurant/management/treasury', { token: ownerToken });
  const tenant1AccountId = String((ownerTreas.data.accounts as Array<{ id: string }>)[0].id);

  const crossTenantMv = await req('/api/restaurant/management/treasury/movements', {
    method: 'POST',
    token: tenant2Token,
    body: {
      treasuryAccountId: tenant1AccountId,
      direction: 'OUT',
      amountXof: 1000,
      label: 'Tentative cross-tenant',
    },
  });
  assert.equal(crossTenantMv.status, 404);
});

test('9. Expense update/delete resyncs treasury & SYSCOHADA, PENDING->PAID creates EXPENSE_SETTLEMENT, PO shadow expense blocked (409)', async () => {
  const token = await loginAs('proprietaire@lesillage.ci');
  const today = new Date().toISOString().slice(0, 10);

  const treasRes = await req('/api/restaurant/management/treasury', { token });
  const accounts = treasRes.data.accounts as Array<{ id: string; code: string; balanceXof: number }>;
  const cashAcc = accounts.find((a) => a.code === 'CASH_MAIN')!;
  const bankAcc = accounts.find((a) => a.code === 'BANK_MAIN')!;

  // 1) Create PAID expense on CASH_MAIN
  const createExp = await req('/api/restaurant/expenses', {
    method: 'POST',
    token,
    body: {
      category: 'Entretien',
      description: 'Réparation climatisation test',
      amountXof: 40000,
      expenseDate: today,
      treasuryAccountId: cashAcc.id,
      paymentMethod: 'CASH',
      chargeType: 'VARIABLE',
      status: 'PAID',
      reference: 'EXP-EDIT-1',
    },
  });
  assert.equal(createExp.status, 201);
  const expId = String(createExp.data.id);

  // Edit PAID expense: change amount 40000 -> 55000 and switch wallet CASH_MAIN -> BANK_MAIN
  const editExp = await req(`/api/restaurant/expenses/${expId}`, {
    method: 'PATCH',
    token,
    body: {
      amountXof: 55000,
      treasuryAccountId: bankAcc.id,
      paymentMethod: 'TRANSFER',
    },
  });
  assert.equal(editExp.status, 200);

  const treasAfterEdit = await req('/api/restaurant/management/treasury', { token });
  const accAfterEdit = treasAfterEdit.data.accounts as Array<{ id: string; balanceXof: number }>;
  assert.equal(
    accAfterEdit.find((a) => a.id === cashAcc.id)!.balanceXof,
    cashAcc.balanceXof,
    'Old wallet should be fully refunded after switching treasuryAccountId',
  );
  assert.equal(
    accAfterEdit.find((a) => a.id === bankAcc.id)!.balanceXof,
    bankAcc.balanceXof - 55000,
    'New wallet should be debited updated amount',
  );

  const db = getKnex();
  const activeExpEntries = (await db('accounting_entries')
    .where({ source_type: 'EXPENSE', source_id: expId, status: 'POSTED' })) as Array<{
    total_debit_xof: number;
  }>;
  assert.equal(activeExpEntries.length, 1);
  assert.equal(Number(activeExpEntries[0].total_debit_xof), 55000);

  const reversedExpEntries = await db('accounting_entries')
    .where({ source_type: 'EXPENSE', source_id: expId, status: 'REVERSED' });
  assert.ok(reversedExpEntries.length >= 1, 'Previous EXPENSE entry should be reversed cleanly');

  // 2) Create PENDING expense then transition to PAID -> creates EXPENSE_SETTLEMENT (401 -> 5xx, journal TR)
  const pendingExp = await req('/api/restaurant/expenses', {
    method: 'POST',
    token,
    body: {
      category: 'Fournitures',
      description: 'Facture différée',
      amountXof: 25000,
      expenseDate: today,
      treasuryAccountId: cashAcc.id,
      paymentMethod: 'CASH',
      chargeType: 'VARIABLE',
      status: 'PENDING',
    },
  });
  assert.equal(pendingExp.status, 201);
  const pendingId = String(pendingExp.data.id);

  const settleRes = await req(`/api/restaurant/expenses/${pendingId}`, {
    method: 'PATCH',
    token,
    body: { status: 'PAID' },
  });
  assert.equal(settleRes.status, 200);

  const settlementEntry = (await db('accounting_entries')
    .where({ source_type: 'EXPENSE_SETTLEMENT', source_id: pendingId, status: 'POSTED' })
    .first()) as { journal_code: string; total_debit_xof: number } | undefined;
  assert.ok(settlementEntry, 'Settling a PENDING expense must create EXPENSE_SETTLEMENT entry');
  assert.equal(settlementEntry.journal_code, 'TR');
  assert.equal(Number(settlementEntry.total_debit_xof), 25000);

  // 3) Delete the first PAID expense -> refunds BANK_MAIN and reverses active EXPENSE entry
  const delExp = await req(`/api/restaurant/expenses/${expId}`, {
    method: 'DELETE',
    token,
  });
  assert.equal(delExp.status, 200);

  const treasAfterDel = await req('/api/restaurant/management/treasury', { token });
  const accAfterDel = treasAfterDel.data.accounts as Array<{ id: string; balanceXof: number }>;
  assert.equal(
    accAfterDel.find((a) => a.id === bankAcc.id)!.balanceXof,
    bankAcc.balanceXof,
    'Deleted expense must refund wallet',
  );
  const remainingActiveExp = await db('accounting_entries')
    .where({ source_type: 'EXPENSE', source_id: expId, status: 'POSTED' });
  assert.equal(remainingActiveExp.length, 0);

  // 4) PO-linked shadow expense cannot be edited or deleted directly (409)
  const stockForPo = await req('/api/restaurant/stocks', {
    method: 'POST',
    token,
    body: { name: 'Tomate shadow test', unit: 'kg', quantity: 2, minThreshold: 1, unitCostXof: 500 },
  });
  assert.equal(stockForPo.status, 201);
  const poForShadow = await req('/api/restaurant/purchase-orders', {
    method: 'POST',
    token,
    body: {
      supplierName: 'Fournisseur Shadow',
      status: 'ORDERED',
      items: [{ stockId: String(stockForPo.data.id), quantity: 4, unitCostXof: 500 }],
    },
  });
  assert.equal(poForShadow.status, 201);
  const realPoId = String((poForShadow.data.purchaseOrder as { id: string }).id);

  const cashRow = (await db('treasury_accounts')
    .where({ id: cashAcc.id })
    .first('restaurant_id')) as { restaurant_id: string };
  const shadowId = `shadow-exp-${Date.now()}`;
  const nowIso = new Date().toISOString();
  await db('expenses').insert({
    id: shadowId,
    restaurant_id: cashRow.restaurant_id,
    category: 'Approvisionnement',
    description: 'Bon de commande lié',
    amount_xof: 2000,
    expense_date: today,
    payment_method: 'CASH',
    charge_type: 'VARIABLE',
    status: 'PAID',
    purchase_order_id: realPoId,
    created_at: nowIso,
  });
  const blockShadowEdit = await req(`/api/restaurant/expenses/${shadowId}`, {
    method: 'PATCH',
    token,
    body: { amountXof: 15000 },
  });
  assert.equal(blockShadowEdit.status, 409);
  const blockShadowDel = await req(`/api/restaurant/expenses/${shadowId}`, {
    method: 'DELETE',
    token,
  });
  assert.equal(blockShadowDel.status, 409);
});

test('10. Treasury wallet create, rename/archive, default protection (409), archived guard (409), and pagination', async () => {
  const token = await loginAs('proprietaire@lesillage.ci');

  // Create custom wallet
  const createAcc = await req('/api/restaurant/management/treasury/accounts', {
    method: 'POST',
    token,
    body: {
      code: 'ORANGE_BIZ',
      label: 'Orange Money Pro',
      accountType: 'MOBILE_MONEY',
      syscohadaCode: '573',
      openingBalanceXof: 15000,
    },
  });
  assert.equal(createAcc.status, 201);
  const customId = String((createAcc.data.account as { id: string }).id);

  // Rename & archive custom wallet
  const renameAcc = await req(`/api/restaurant/management/treasury/accounts/${customId}`, {
    method: 'PATCH',
    token,
    body: { label: 'Orange Money Pro Renommé', active: false },
  });
  assert.equal(renameAcc.status, 200);
  const updatedAcc = renameAcc.data.account as { label: string; active: boolean };
  assert.equal(updatedAcc.label, 'Orange Money Pro Renommé');
  assert.equal(updatedAcc.active, false);

  // Posting movement to archived wallet must return 409
  const blockedMv = await req('/api/restaurant/management/treasury/movements', {
    method: 'POST',
    token,
    body: {
      treasuryAccountId: customId,
      direction: 'IN',
      amountXof: 5000,
      label: 'Mouvement sur compte archivé',
    },
  });
  assert.equal(blockedMv.status, 409);

  // Archiving default CASH_MAIN must return 409
  const treasRes = await req('/api/restaurant/management/treasury', { token });
  const cashMain = (treasRes.data.accounts as Array<{ id: string; code: string }>).find(
    (a) => a.code === 'CASH_MAIN',
  )!;
  const archiveMain = await req(`/api/restaurant/management/treasury/accounts/${cashMain.id}`, {
    method: 'PATCH',
    token,
    body: { active: false },
  });
  assert.equal(archiveMain.status, 409);

  // Pagination & server summary check
  const pageRes = await req('/api/restaurant/management/treasury?limit=2&offset=0', { token });
  assert.equal(pageRes.status, 200);
  const movements = pageRes.data.movements as Array<{ id: string }>;
  const pagination = pageRes.data.pagination as {
    limit: number;
    offset: number;
    totalCount: number;
    hasMore: boolean;
  };
  const summary = pageRes.data.summary as { totalInflowXof: number; totalOutflowXof: number };
  assert.equal(movements.length, 2);
  assert.equal(pagination.limit, 2);
  assert.equal(pagination.offset, 0);
  assert.ok(pagination.totalCount > 2);
  assert.equal(pagination.hasMore, true);
  assert.equal(typeof summary.totalInflowXof, 'number');
  assert.equal(typeof summary.totalOutflowXof, 'number');
});

test('11. Suppliers: edit/archive + direct payment without PO updates supplier balanceDueXof & overview payables', async () => {
  const token = await loginAs('proprietaire@lesillage.ci');

  // Create stock & supplier
  const stockRes = await req('/api/restaurant/stocks', {
    method: 'POST',
    token,
    body: {
      name: 'Riz parfumé test paiement direct',
      unit: 'kg',
      quantity: 10,
      minThreshold: 5,
      unitCostXof: 800,
    },
  });
  assert.equal(stockRes.status, 201);
  const stockId = String(stockRes.data.id);

  const supRes = await req('/api/restaurant/management/suppliers', {
    method: 'POST',
    token,
    body: {
      name: 'Fournisseur Direct Test',
      contactName: 'Awa Diallo',
      category: 'ALIMENTAIRE',
      paymentTermsDays: 15,
    },
  });
  assert.equal(supRes.status, 201);
  const supId = String((supRes.data.supplier as { id: string }).id);

  // Edit supplier details
  const editSup = await req(`/api/restaurant/management/suppliers/${supId}`, {
    method: 'PATCH',
    token,
    body: { contactName: 'Awa Diallo-Koné', email: 'awa@fournisseur.ci' },
  });
  assert.equal(editSup.status, 200);

  // Create & receive PO of 20 * 800 = 16000
  const poRes = await req('/api/restaurant/purchase-orders', {
    method: 'POST',
    token,
    body: {
      supplierId: supId,
      supplierName: 'Fournisseur Direct Test',
      status: 'ORDERED',
      items: [{ stockId, quantity: 20, unitCostXof: 800 }],
    },
  });
  assert.equal(poRes.status, 201);
  const poId = String((poRes.data.purchaseOrder as { id: string }).id);

  const recvRes = await req(`/api/restaurant/purchase-orders/${poId}/status`, {
    method: 'PATCH',
    token,
    body: { status: 'RECEIVED' },
  });
  assert.equal(recvRes.status, 200);

  const ovBefore = await req('/api/restaurant/management/overview', { token });
  const payablesBefore = Number(ovBefore.data.payablesXof);

  // Make direct supplier payment WITHOUT purchaseOrderId for 6000
  const treasRes = await req('/api/restaurant/management/treasury', { token });
  const cashAcc = (treasRes.data.accounts as Array<{ id: string; code: string }>).find(
    (a) => a.code === 'CASH_MAIN',
  )!;

  const directPay = await req('/api/restaurant/management/suppliers/payments', {
    method: 'POST',
    token,
    body: {
      supplierId: supId,
      treasuryAccountId: cashAcc.id,
      paymentMethod: 'CASH',
      amountXof: 6000,
      reference: 'ACOMPTE-DIRECT',
    },
  });
  assert.equal(directPay.status, 201);

  const supList = await req('/api/restaurant/management/suppliers', { token });
  const targetSup = (supList.data.suppliers as Array<{
    id: string;
    contactName: string;
    totalBilledXof: number;
    totalPaidXof: number;
    balanceDueXof: number;
  }>).find((s) => s.id === supId)!;
  assert.equal(targetSup.contactName, 'Awa Diallo-Koné');
  assert.equal(targetSup.totalBilledXof, 16000);
  assert.equal(targetSup.totalPaidXof, 6000);
  assert.equal(targetSup.balanceDueXof, 10000);

  const ovAfter = await req('/api/restaurant/management/overview', { token });
  assert.equal(Number(ovAfter.data.payablesXof), payablesBefore - 6000);
});

test('12. Staff SALARIED normalization, payroll slip edit, negative customer ADJUSTMENT & unsyncedOperationsEstimate', async () => {
  const token = await loginAs('proprietaire@lesillage.ci');

  // 1) Staff MONTHLY -> normalized to SALARIED cleanly
  const staffRes = await req('/api/restaurant/staff', { token });
  const members = staffRes.data.staff as Array<{ id: string; role: string; status: string }>;
  const cook = members.find((m) => m.role === 'KITCHEN_BAR' && m.status === 'ACTIVE')!;
  assert.ok(cook);

  const patchStaff = await req(`/api/restaurant/staff/${cook.id}`, {
    method: 'PATCH',
    token,
    body: { employmentType: 'MONTHLY', baseSalaryXof: 110000, defaultBonusXof: 5000 },
  });
  assert.equal(patchStaff.status, 200);

  const payrollMonth = '2026-11';
  const genRes = await req('/api/restaurant/management/payroll/generate', {
    method: 'POST',
    token,
    body: { periodMonth: payrollMonth },
  });
  assert.equal(genRes.status, 200);

  const payrollList = await req(`/api/restaurant/management/payroll?periodMonth=${payrollMonth}`, {
    token,
  });
  const staffComp = (payrollList.data.staffCompensation as Array<{
    id: string;
    employmentType: string;
  }>).find((s) => s.id === cook.id)!;
  assert.equal(staffComp.employmentType, 'SALARIED');

  const slip = (payrollList.data.entries as Array<{
    id: string;
    memberId: string | null;
    baseAmountXof: number;
    netAmountXof: number;
  }>).find((e) => e.memberId === cook.id)!;
  assert.ok(slip);

  // Edit slip bonus & deductions via PATCH /management/payroll/:id
  const editSlip = await req(`/api/restaurant/management/payroll/${slip.id}`, {
    method: 'PATCH',
    token,
    body: {
      bonusXof: 15000,
      advanceDeductionXof: 5000,
      otherDeductionXof: 2000,
      status: 'APPROVED',
      notes: 'Prime ajustée',
    },
  });
  assert.equal(editSlip.status, 200);
  const editedSlip = editSlip.data as { netAmountXof: number; status: string };
  assert.equal(editedSlip.status, 'APPROVED');
  assert.equal(editedSlip.netAmountXof, slip.baseAmountXof + 15000 - 5000 - 2000);

  // 2) Customer negative ADJUSTMENT
  const custRes = await req('/api/restaurant/customers', {
    method: 'POST',
    token,
    body: { fullName: 'Client Ajustement Test', phone: '+2250505050505', creditLimitXof: 50000 },
  });
  assert.equal(custRes.status, 201);
  const custId = String(custRes.data.id);

  // Negative adjustment at 0 balance must return 400
  const negAtZero = await req(`/api/restaurant/management/customer-credits/${custId}/transactions`, {
    method: 'POST',
    token,
    body: { txType: 'ADJUSTMENT', amountXof: -5000, notes: 'Invalide à solde nul' },
  });
  assert.equal(negAtZero.status, 400);

  // Charge 20000 then negative adjustment -5000 -> balance 15000 and OD accounting 701->411
  const chargeRes = await req(`/api/restaurant/management/customer-credits/${custId}/transactions`, {
    method: 'POST',
    token,
    body: { txType: 'CHARGE', amountXof: 20000 },
  });
  assert.equal(chargeRes.status, 201);

  const negAdj = await req(`/api/restaurant/management/customer-credits/${custId}/transactions`, {
    method: 'POST',
    token,
    body: { txType: 'ADJUSTMENT', amountXof: -5000, notes: 'Geste commercial' },
  });
  assert.equal(negAdj.status, 201);
  assert.equal(negAdj.data.balanceAfterXof, 15000);
  const adjTxId = String(negAdj.data.id);

  const db = getKnex();
  const adjAcc = (await db('accounting_entries')
    .where({ source_type: 'CUSTOMER_CREDIT_TX', source_id: adjTxId, status: 'POSTED' })
    .first()) as { journal_code: string; total_debit_xof: number } | undefined;
  assert.ok(adjAcc, 'Negative customer ADJUSTMENT must auto-post accounting entry');
  assert.equal(adjAcc.journal_code, 'OD');
  assert.equal(Number(adjAcc.total_debit_xof), 5000);

  // 3) Sync accounting & verify unsyncedOperationsEstimate === 0
  const syncRes = await req('/api/restaurant/accounting/sync', {
    method: 'POST',
    token,
    body: {},
  });
  assert.equal(syncRes.status, 200);

  const ovRes = await req('/api/restaurant/management/overview', { token });
  assert.equal(ovRes.status, 200);
  assert.equal(Number(ovRes.data.unsyncedOperationsEstimate), 0);
});

