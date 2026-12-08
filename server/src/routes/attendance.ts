import { Router } from 'express';
import { z } from 'zod';
import { getDb, withTransaction } from '../db/connection.js';
import { requireBusinessAccess, resolveScopedBranchId } from '../middleware/auth.js';
import { addDaysISO, nowIso, todayIST } from '../utils/date.js';
import { logAudit } from '../services/audit.js';
import { dispatchNotification } from '../services/notifications.js';
import { mulMoney, roundMoney } from '../utils/money.js';

export const attendanceRouter = Router({ mergeParams: true });

attendanceRouter.get('/', requireBusinessAccess('attendance.view', { allowWhenSubscriptionExpired: true }), (req, res) => {
  const bizId = Number(req.params.bizId);
  const date = String(req.query.date || todayIST());
  const mealSlot = String(req.query.mealSlot || 'lunch');
  const db = getDb();

  let scopedBranch: number | null;
  try {
    scopedBranch = resolveScopedBranchId(req, req.query.branchId as string | undefined);
  } catch (err: unknown) {
    res.status(403).json({ error: (err as Error).message });
    return;
  }

  const branchFilter = scopedBranch ? 'AND c.branch_id = ?' : '';
  const params = scopedBranch ? [date, mealSlot, bizId, scopedBranch] : [date, mealSlot, bizId];

  const roster = db
    .prepare(`
      SELECT c.id as customer_id, c.customer_code, c.full_name, c.phone, c.status as customer_status,
             c.dietary_preference, c.qr_token, c.branch_id,
             ar.id as attendance_id, ar.status as attendance_status, ar.check_in_method, ar.is_late, ar.marked_by, ar.updated_at as marked_at,
             u.full_name as marked_by_name
      FROM customers c
      LEFT JOIN attendance_records ar ON ar.customer_id = c.id AND ar.attendance_date = ? AND ar.meal_slot = ?
      LEFT JOIN users u ON u.id = ar.marked_by
      WHERE c.business_id = ? ${branchFilter} AND c.deleted_at IS NULL AND c.status IN ('active','paused','overdue')
      ORDER BY c.full_name ASC
    `)
    .all(...params);

  // Kitchen headcount summary across all meal slots for that date
  const headcountParams = scopedBranch ? [bizId, date, scopedBranch] : [bizId, date];
  const headcount = db
    .prepare(`
      SELECT meal_slot,
             SUM(CASE WHEN status = 'present' THEN 1 ELSE 0 END) as present_count,
             SUM(CASE WHEN status = 'absent' THEN 1 ELSE 0 END) as absent_count,
             SUM(CASE WHEN status IN ('leave','paused') THEN 1 ELSE 0 END) as on_leave_count
      FROM attendance_records
      WHERE business_id = ? AND attendance_date = ? ${scopedBranch ? 'AND branch_id = ?' : ''}
      GROUP BY meal_slot
    `)
    .all(...headcountParams);

  const extras = db
    .prepare(`
      SELECT e.*, c.full_name as customer_name
      FROM extra_meal_logs e
      LEFT JOIN customers c ON c.id = e.customer_id
      WHERE e.business_id = ? AND e.meal_date = ? ${scopedBranch ? 'AND e.branch_id = ?' : ''}
      ORDER BY e.id DESC
    `)
    .all(...headcountParams);

  res.json({ date, mealSlot, roster, headcount, extras });
});

attendanceRouter.post('/mark', requireBusinessAccess('attendance.mark'), (req, res) => {
  const bizId = Number(req.params.bizId);
  const schema = z.object({
    date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).default(todayIST()),
    mealSlot: z.enum(['breakfast', 'lunch', 'snacks', 'dinner']),
    entries: z
      .array(
        z.object({
          customerId: z.number().int().positive(),
          status: z.enum(['present', 'absent', 'paused', 'leave']),
          isLate: z.boolean().default(false),
          notes: z.string().max(300).optional(),
        })
      )
      .min(1),
    method: z.enum(['manual', 'bulk']).default('manual'),
  });

  const parsed = schema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid attendance payload' });
    return;
  }

  const d = parsed.data;
  const db = getDb();
  const now = nowIso();
  const scopedBranch = req.membership?.branch_id ?? null;

  let markedCount = 0;
  withTransaction(db, () => {
    const upsert = db.prepare(`
      INSERT INTO attendance_records (business_id, branch_id, customer_id, attendance_date, meal_slot, status, check_in_method, is_late, marked_by, notes, created_at, updated_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      ON CONFLICT(business_id, customer_id, attendance_date, meal_slot)
      DO UPDATE SET status = excluded.status, check_in_method = excluded.check_in_method, is_late = excluded.is_late, marked_by = excluded.marked_by, notes = excluded.notes, updated_at = excluded.updated_at
    `);

    for (const entry of d.entries) {
      const cust = db
        .prepare('SELECT id, branch_id FROM customers WHERE id = ? AND business_id = ? AND deleted_at IS NULL')
        .get(entry.customerId, bizId) as { id: number; branch_id: number } | undefined;
      if (!cust) continue;
      if (scopedBranch && cust.branch_id !== scopedBranch) {
        throw Object.assign(new Error('Forbidden: customer belongs to another branch'), { status: 403 });
      }
      upsert.run(
        bizId,
        cust.branch_id,
        cust.id,
        d.date,
        d.mealSlot,
        entry.status,
        d.entries.length > 1 ? 'bulk' : d.method,
        entry.isLate ? 1 : 0,
        req.user!.id,
        entry.notes ?? null,
        now,
        now
      );
      markedCount += 1;
    }

    logAudit(db, {
      actorUserId: req.user!.id,
      businessId: bizId,
      branchId: scopedBranch,
      action: 'attendance.marked',
      entityType: 'attendance',
      entityId: `${d.date}:${d.mealSlot}`,
      after: { count: markedCount, date: d.date, mealSlot: d.mealSlot },
      ipAddress: req.ip,
    });
  });

  res.json({ ok: true, markedCount });
});

// QR Check-in: strictly prevents duplicate check-in for the same customer, date, and meal slot
attendanceRouter.post('/qr-checkin', requireBusinessAccess('attendance.mark'), (req, res) => {
  const bizId = Number(req.params.bizId);
  const schema = z.object({
    qrToken: z.string().min(6),
    mealSlot: z.enum(['breakfast', 'lunch', 'snacks', 'dinner']),
    date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).default(todayIST()),
  });
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Valid qrToken and mealSlot are required' });
    return;
  }

  const d = parsed.data;
  const db = getDb();
  const cust = db
    .prepare('SELECT id, branch_id, full_name, customer_code, status FROM customers WHERE qr_token = ? AND business_id = ? AND deleted_at IS NULL')
    .get(d.qrToken.trim(), bizId) as
    | { id: number; branch_id: number; full_name: string; customer_code: string; status: string }
    | undefined;

  if (!cust) {
    res.status(404).json({ error: 'Invalid QR code for this business' });
    return;
  }
  if (req.membership?.branch_id && cust.branch_id !== req.membership.branch_id) {
    res.status(403).json({ error: 'Customer belongs to a different branch' });
    return;
  }
  if (cust.status !== 'active' && cust.status !== 'overdue') {
    res.status(400).json({ error: `Customer status is ${cust.status}; check-in not allowed.` });
    return;
  }

  const existing = db
    .prepare("SELECT id, status FROM attendance_records WHERE business_id = ? AND customer_id = ? AND attendance_date = ? AND meal_slot = ?")
    .get(bizId, cust.id, d.date, d.mealSlot) as { id: number; status: string } | undefined;

  if (existing && existing.status === 'present') {
    res.status(409).json({
      error: `Duplicate QR check-in blocked: ${cust.full_name} (${cust.customer_code}) already checked in for ${d.mealSlot} on ${d.date}.`,
      duplicate: true,
    });
    return;
  }

  const now = nowIso();
  if (existing) {
    db.prepare(
      "UPDATE attendance_records SET status = 'present', check_in_method = 'qr_scan', marked_by = ?, updated_at = ? WHERE id = ?"
    ).run(req.user!.id, now, existing.id);
  } else {
    db.prepare(`
      INSERT INTO attendance_records (business_id, branch_id, customer_id, attendance_date, meal_slot, status, check_in_method, marked_by, created_at, updated_at)
      VALUES (?, ?, ?, ?, ?, 'present', 'qr_scan', ?, ?, ?)
    `).run(bizId, cust.branch_id, cust.id, d.date, d.mealSlot, req.user!.id, now, now);
  }

  res.status(201).json({
    ok: true,
    customer: { id: cust.id, full_name: cust.full_name, customer_code: cust.customer_code },
    date: d.date,
    mealSlot: d.mealSlot,
  });
});

attendanceRouter.post('/extra-meal', requireBusinessAccess('attendance.mark'), (req, res) => {
  const bizId = Number(req.params.bizId);
  const schema = z.object({
    branchId: z.number().int().positive().optional(),
    customerId: z.number().int().positive().optional().nullable(),
    mealDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).default(todayIST()),
    mealSlot: z.enum(['breakfast', 'lunch', 'snacks', 'dinner']),
    mealKind: z.enum(['extra_meal', 'guest_meal']),
    quantity: z.number().int().min(1).max(50).default(1),
    unitPrice: z.number().min(0),
    guestName: z.string().max(100).optional(),
    paymentStatus: z.enum(['paid_cash', 'paid_upi', 'billed']).default('paid_cash'),
    notes: z.string().max(300).optional(),
  });
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid extra meal payload' });
    return;
  }

  const d = parsed.data;
  const db = getDb();
  let branchId: number | null;
  try {
    branchId = resolveScopedBranchId(req, d.branchId);
  } catch (err: unknown) {
    res.status(403).json({ error: (err as Error).message });
    return;
  }
  if (!branchId) {
    const mainBr = db.prepare('SELECT id FROM branches WHERE business_id = ? ORDER BY is_main DESC, id ASC LIMIT 1').get(bizId) as { id: number };
    branchId = mainBr.id;
  }

  const totalPrice = mulMoney(d.unitPrice, d.quantity);
  const now = nowIso();
  const id = withTransaction(db, () => {
    const info = db
      .prepare(`
        INSERT INTO extra_meal_logs (business_id, branch_id, customer_id, meal_date, meal_slot, meal_kind, quantity, unit_price, total_price, guest_name, payment_status, recorded_by, notes, created_at)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      `)
      .run(
        bizId,
        branchId,
        d.customerId ?? null,
        d.mealDate,
        d.mealSlot,
        d.mealKind,
        d.quantity,
        roundMoney(d.unitPrice),
        totalPrice,
        d.guestName ?? null,
        d.paymentStatus,
        req.user!.id,
        d.notes ?? null,
        now
      );
    const logId = Number(info.lastInsertRowid);

    if (d.paymentStatus !== 'billed' && totalPrice > 0) {
      const debitAcc = d.paymentStatus === 'paid_cash' ? 'Cash in Hand' : 'Bank / UPI Account';
      const creditAcc = d.mealKind === 'guest_meal' ? 'Guest Meal Sales' : 'Extra Meal Sales';
      db.prepare(`
        INSERT INTO accounting_entries (business_id, branch_id, entry_date, reference_type, reference_id, debit_account, credit_account, amount, description, created_by, created_at)
        VALUES (?, ?, ?, 'extra_meal', ?, ?, ?, ?, ?, ?, ?)
      `).run(bizId, branchId, d.mealDate, logId, debitAcc, creditAcc, totalPrice, `${d.mealKind} x${d.quantity}`, req.user!.id, now);
    }

    return logId;
  });

  res.status(201).json({ id, totalPrice });
});

attendanceRouter.get('/requests', requireBusinessAccess('attendance.view', { allowWhenSubscriptionExpired: true }), (req, res) => {
  const bizId = Number(req.params.bizId);
  const db = getDb();
  const scopedBranch = req.membership?.branch_id ?? null;

  const leaves = db
    .prepare(`
      SELECT l.*, c.full_name as customer_name, c.customer_code
      FROM leave_pause_requests l
      JOIN customers c ON c.id = l.customer_id
      WHERE l.business_id = ? ${scopedBranch ? 'AND l.branch_id = ?' : ''}
      ORDER BY l.id DESC LIMIT 100
    `)
    .all(...(scopedBranch ? [bizId, scopedBranch] : [bizId]));

  const corrections = db
    .prepare(`
      SELECT ac.*, c.full_name as customer_name, c.customer_code
      FROM attendance_corrections ac
      JOIN customers c ON c.id = ac.customer_id
      WHERE ac.business_id = ? ${scopedBranch ? 'AND ac.branch_id = ?' : ''}
      ORDER BY ac.id DESC LIMIT 100
    `)
    .all(...(scopedBranch ? [bizId, scopedBranch] : [bizId]));

  res.json({ leaveRequests: leaves, correctionRequests: corrections });
});

attendanceRouter.post('/requests/leave/:reqId/review', requireBusinessAccess('attendance.approve_requests'), async (req, res) => {
  const bizId = Number(req.params.bizId);
  const reqId = Number(req.params.reqId);
  const decision = req.body?.decision === 'approved' ? 'approved' : 'rejected';
  const reviewNotes = String(req.body?.reviewNotes || '');
  const db = getDb();

  const leave = db
    .prepare('SELECT l.*, c.user_id FROM leave_pause_requests l JOIN customers c ON c.id = l.customer_id WHERE l.id = ? AND l.business_id = ?')
    .get(reqId, bizId) as
    | {
        id: number;
        branch_id: number;
        customer_id: number;
        user_id: number | null;
        start_date: string;
        end_date: string;
        meal_slots_json: string;
        request_type: string;
        status: string;
      }
    | undefined;

  if (!leave || leave.status !== 'pending') {
    res.status(404).json({ error: 'Pending leave/pause request not found' });
    return;
  }

  const now = nowIso();
  withTransaction(db, () => {
    db.prepare('UPDATE leave_pause_requests SET status = ?, reviewed_by = ?, review_notes = ?, reviewed_at = ? WHERE id = ?').run(
      decision,
      req.user!.id,
      reviewNotes || null,
      now,
      reqId
    );

    if (decision === 'approved') {
      const slots: string[] = JSON.parse(leave.meal_slots_json || '["lunch","dinner"]');
      let cur = leave.start_date;
      const upsert = db.prepare(`
        INSERT INTO attendance_records (business_id, branch_id, customer_id, attendance_date, meal_slot, status, check_in_method, marked_by, notes, created_at, updated_at)
        VALUES (?, ?, ?, ?, ?, ?, 'leave_auto', ?, ?, ?, ?)
        ON CONFLICT(business_id, customer_id, attendance_date, meal_slot)
        DO UPDATE SET status = excluded.status, updated_at = excluded.updated_at
      `);
      while (cur <= leave.end_date) {
        for (const sl of slots) {
          upsert.run(
            bizId,
            leave.branch_id,
            leave.customer_id,
            cur,
            sl,
            leave.request_type === 'meal_pause' ? 'paused' : 'leave',
            req.user!.id,
            `Approved ${leave.request_type}`,
            now,
            now
          );
        }
        cur = addDaysISO(cur, 1);
      }
    }
  });

  if (leave.user_id) {
    await dispatchNotification(db, {
      userId: leave.user_id,
      businessId: bizId,
      type: `leave_${decision}`,
      title: `Leave / Meal-Pause Request ${decision.toUpperCase()}`,
      body: `Your request for ${leave.start_date} to ${leave.end_date} was ${decision}. ${reviewNotes}`,
      linkUrl: '/portal',
    });
  }

  res.json({ ok: true, status: decision });
});

attendanceRouter.post('/requests/correction/:reqId/review', requireBusinessAccess('attendance.approve_requests'), (req, res) => {
  const bizId = Number(req.params.bizId);
  const reqId = Number(req.params.reqId);
  const decision = req.body?.decision === 'approved' ? 'approved' : 'rejected';
  const db = getDb();
  const corr = db
    .prepare('SELECT * FROM attendance_corrections WHERE id = ? AND business_id = ?')
    .get(reqId, bizId) as
    | { id: number; branch_id: number; customer_id: number; attendance_date: string; meal_slot: string; requested_status: string; status: string }
    | undefined;
  if (!corr || corr.status !== 'pending') {
    res.status(404).json({ error: 'Pending correction request not found' });
    return;
  }

  const now = nowIso();
  withTransaction(db, () => {
    db.prepare('UPDATE attendance_corrections SET status = ?, reviewed_by = ?, reviewed_at = ? WHERE id = ?').run(
      decision,
      req.user!.id,
      now,
      reqId
    );
    if (decision === 'approved') {
      db.prepare(`
        INSERT INTO attendance_records (business_id, branch_id, customer_id, attendance_date, meal_slot, status, check_in_method, marked_by, notes, created_at, updated_at)
        VALUES (?, ?, ?, ?, ?, ?, 'manual', ?, 'Approved attendance correction', ?, ?)
        ON CONFLICT(business_id, customer_id, attendance_date, meal_slot)
        DO UPDATE SET status = excluded.status, marked_by = excluded.marked_by, updated_at = excluded.updated_at
      `).run(bizId, corr.branch_id, corr.customer_id, corr.attendance_date, corr.meal_slot, corr.requested_status, req.user!.id, now, now);
    }
  });

  res.json({ ok: true, status: decision });
});

attendanceRouter.get('/report/monthly', requireBusinessAccess('reports.operational', { allowWhenSubscriptionExpired: true }), (req, res) => {
  const bizId = Number(req.params.bizId);
  const month = String(req.query.month || todayIST().slice(0, 7));
  const db = getDb();
  const rows = db
    .prepare(`
      SELECT c.id as customer_id, c.customer_code, c.full_name,
             SUM(CASE WHEN ar.status = 'present' THEN 1 ELSE 0 END) as meals_present,
             SUM(CASE WHEN ar.status = 'absent' THEN 1 ELSE 0 END) as meals_absent,
             SUM(CASE WHEN ar.status IN ('leave','paused') THEN 1 ELSE 0 END) as meals_paused_leave
      FROM customers c
      LEFT JOIN attendance_records ar ON ar.customer_id = c.id AND substr(ar.attendance_date, 1, 7) = ?
      WHERE c.business_id = ? AND c.deleted_at IS NULL
      GROUP BY c.id
      ORDER BY c.full_name ASC
    `)
    .all(month, bizId);

  res.json({ month, summary: rows });
});
