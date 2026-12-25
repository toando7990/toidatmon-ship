// ============================================================
// routes/create.js — POST /order/create (rate-limited)
// ============================================================
// Frontend (vps-client.ts) calls POST /order/create with CreateOrderPayload:
//   { restaurantId, pickupAddress, cusName, cusPhone, cusAddress, cusTaxCode, receiverEmail,
//     items:[{itemId,name,quantity,price,vatRate,unitName}],
//     shippingFee, ahamoveOrderId }
// Returns CreateOrderResponse (camelCase):
//   { orderId, ok, error? }
//
// 1. Lưu SQLite (orders + order_items) — khách tự đặt tài xế qua app ngoài,
//    không tạo đơn AhaMove (đã gỡ hoàn toàn — xem lib/canister.js, webhooks.js).
// 2. Push canister createOrder (HMAC). Nếu fail → retry queue (sync.js).
// ============================================================

const express = require('express');
const crypto = require('crypto');
const canister = require('../lib/canister');
const delivery = require('../lib/delivery');
const { generatePickupCode } = require('../lib/pickup-code');
const { rateLimit } = require('../middleware/rate-limit');

const router = express.Router();
const VAT_RATE = 0.08;

// Rate-limit: 30 req/phút/IP — CHỈ áp dụng cho route tạo đơn cụ thể
// (KHÔNG dùng router.use() không path — mount chung tại '/' cùng các
// router khác nên sẽ vô tình tính luôn MỌI request khác đi qua trước khi
// tới đúng route của chúng, gây lỗi rate-limit sai chỗ toàn hệ thống —
// đã tự phát hiện + sửa lỗi này).
router.use('/order/create', rateLimit({ windowMs: 60000, max: 30, message: 'Too many create requests' }));

// Danh sách chi nhánh theo đối tác, nhớ 60 giây (kiểm tra mỗi đơn).
const restaurantCache = new Map(); // tenantId → { ids:Set, expiresAt }
async function restaurantBelongsTo(tenantId, restaurantId) {
  const hit = restaurantCache.get(tenantId);
  if (hit && hit.expiresAt > Date.now() && hit.ids.has(restaurantId)) return true;
  const list = await canister.listRestaurants(tenantId);
  const ids = new Set(list.map((r) => r.restaurantId));
  restaurantCache.set(tenantId, { ids, expiresAt: Date.now() + 60000 });
  return ids.has(restaurantId);
}

async function checkCounterDevice(tenantId, restaurantId, credential) {
  if (!credential) return { ok: false, status: 403, error: 'Máy này chưa được kích hoạt bán quầy.' };
  let device;
  let plan;
  try {
    [device, plan] = await Promise.all([
      canister.getDeviceByCredential(credential),
      canister.getCounterPlanActive(tenantId),
    ]);
  } catch (e) {
    console.error('[create] kiểm tra máy quầy lỗi:', tenantId, e.message);
    return { ok: false, status: 502, error: 'Không kiểm tra được máy quầy, vui lòng thử lại.' };
  }
  const roleOk = device && ['cashier', 'tenantAdmin', 'restaurantManager'].includes(device.role);
  const restOk = device && (device.restaurantId === '' || device.restaurantId === restaurantId);
  if (!roleOk || device.tenantId !== tenantId || !restOk) {
    return { ok: false, status: 403, error: 'Máy này không có quyền bán tại quầy của cửa hàng.' };
  }
  if (!plan) {
    return { ok: false, status: 403, error: 'Cửa hàng chưa đăng ký gói bán tại quầy.' };
  }
  return { ok: true, device };
}

// POST /order/create
router.post('/order/create', async (req, res, next) => {
  try {
    const db = req.app.locals.db;
    const body = req.body || {};
    const {
      restaurantId, pickupAddress, cusName, cusPhone, cusAddress, cusTaxCode, receiverEmail,
      items, shippingFee: frontendShippingFee, ahamoveOrderId: frontendAhamoveOrderId,
      dropLat, dropLng,
      voucherCode, isCounterOrder,
    } = body;
    // Toạ độ khách — lưu lại để đặt tài xế (và đặt lại khi chuyển hãng).
    const coord = (v) => (v !== null && v !== undefined && v !== '' && Number.isFinite(Number(v)) ? Number(v) : null);
    const cusLat = isCounterOrder ? null : coord(dropLat);
    const cusLng = isCounterOrder ? null : coord(dropLng);
    // Đối tác của đơn (frontend gửi kèm tenantId). Thiếu → đối tác mặc định.
    const tenantId = canister.tenantOr(body.tenantId);
    const orderId = `ORD-${Date.now()}-${crypto.randomBytes(4).toString('hex')}`;
    const now = Date.now();
    // Mã 6 ký tự khách xem trong "Theo dõi đơn" và tự báo cho tài xế —
    // xem lib/pickup-code.js. Sinh 1 lần lúc tạo đơn, không đổi sau đó.
    const pickupCode = generatePickupCode();

    // Validate required fields.
    if (!restaurantId || !cusName || !cusPhone || !Array.isArray(items) || items.length === 0) {
      return res.status(400).json({ ok: false, error: 'Missing required fields' });
    }

    // Đơn tại quầy: phải do máy Chủ cửa hàng / Nhân viên của đúng cửa hàng tạo, và
    // cửa hàng đang có gói bán quầy (đơn quầy được Giờ Vàng không cần email và
    // được xác nhận tiền mặt — không để ai gửi isCounterOrder tuỳ ý).
    if (isCounterOrder) {
      const check = await checkCounterDevice(tenantId, restaurantId, body.deviceCredential);
      if (!check.ok) return res.status(check.status).json({ ok: false, error: check.error });
    }

    // Đơn khách đặt online: đối tác phải đang nhận đơn (không tạm nghỉ) và
    // trong giờ mở cửa — trước đây chỉ trang khách tự chặn. Đơn tại quầy
    // không chặn (nhân viên đang trực tại quầy). Lỗi mạng: cho qua, ghi log.
    if (!isCounterOrder) {
      try {
        // Giai đoạn 3: kiểm tra đúng cửa hàng khách chọn (giờ riêng, tạm
        // nghỉ từng cửa hàng). Canister cũ chưa có hàm → kiểm tra chung.
        let open;
        try {
          open = restaurantId
            ? await canister.isRestaurantOpen(tenantId, restaurantId)
            : await canister.isStoreOpen(tenantId);
        } catch (e) {
          console.error('[create] isRestaurantOpen lỗi, dùng isStoreOpen:', tenantId, e.message);
          open = await canister.isStoreOpen(tenantId);
        }
        if (!open) {
          return res.status(409).json({ ok: false, code: 'STORE_CLOSED', error: restaurantId ? 'Cửa hàng này đang tạm nghỉ hoặc ngoài giờ nhận đơn. Vui lòng chọn cửa hàng khác hoặc quay lại sau.' : 'Cửa hàng đang tạm nghỉ hoặc ngoài giờ nhận đơn. Vui lòng quay lại sau.' });
        }
      } catch (e) {
        console.error('[create] isStoreOpen lỗi:', tenantId, e.message);
      }
    }

    // Chi nhánh phải thuộc đúng đối tác (không cho tạo đơn chéo đối tác).
    try {
      if (!(await restaurantBelongsTo(tenantId, restaurantId))) {
        return res.status(400).json({ ok: false, error: 'Chi nhánh không thuộc cửa hàng này.' });
      }
    } catch (e) {
      console.error('[create] listRestaurants lỗi:', tenantId, e.message);
      return res.status(502).json({ ok: false, error: 'Không kiểm tra được chi nhánh, vui lòng thử lại.' });
    }

    // Tính tiền (frontend gửi price + vatRate trong items)
    // Giá menu đã gồm VAT → không cộng thêm 8% VAT.
    // Khách tự đặt tài xế bằng app ngoài → không tạo đơn Ahamove, không cộng phí ship.
    const goodsAmount = items.reduce((s, it) => s + Number(it.price) * Number(it.quantity), 0);
    const taxTotal = 0;

    // Áp dụng KM (Hệ 1 — theo khung giờ) — 2 đường:
    //   1. Đơn ONLINE (có receiverEmail): applyPromotion — canister tự kiểm
    //      tra email đã xác thực OTP + còn hạn mức (tổng đơn/ngày,
    //      đơn/ngày/khách).
    //   2. Đơn TẠI QUẦY (isCounterOrder=true, routes CounterOrder.tsx):
    //      applyPromotionCounter — KHÔNG cần email, chỉ kiểm tra đang đúng
    //      khung giờ + còn hạn mức TỔNG (không có hạn mức riêng theo khách
    //      — đã xác nhận với người dùng, xem comment đầy đủ ở
    //      mixins/promotion-api.mo).
    // Bất kỳ điều kiện nào không đạt → #err, KHÔNG chặn tạo đơn — chỉ đơn
    // giản là không có KM (theo quyết định đã chốt). goodsAmount ở đây
    // CHƯA trừ KM — dùng làm "tổng tiền đơn" để canister so khớp mức chiết
    // khấu (đã gồm VAT, đúng số khách nhìn thấy lúc đặt hàng).
    let kmProgramCode = '';
    let kmDiscountAmount = 0;
    if (isCounterOrder) {
      try {
        const kmResult = await canister.applyPromotionCounter(tenantId, goodsAmount);
        if (kmResult?.ok) {
          kmProgramCode = kmResult.ok.promotionCode;
          kmDiscountAmount = Number(kmResult.ok.discountAmount);
        }
      } catch (e) {
        console.warn('[create] applyPromotionCounter lỗi (bỏ qua, tạo đơn không KM):', e.message);
      }
    } else if (receiverEmail) {
      try {
        const kmResult = await canister.applyPromotion(tenantId, receiverEmail, goodsAmount);
        if (kmResult?.ok) {
          kmProgramCode = kmResult.ok.promotionCode;
          kmDiscountAmount = Number(kmResult.ok.discountAmount);
        }
        // #err (không có KM đang chạy, chưa xác thực, đạt giới hạn...) —
        // bỏ qua, không log lỗi (đây là trường hợp bình thường, không phải
        // sự cố — hầu hết đơn sẽ #err vì không phải lúc nào cũng có KM).
      } catch (e) {
        console.warn('[create] applyPromotion lỗi (bỏ qua, tạo đơn không KM):', e.message);
      }
    }

    // Tổng tiền đơn thanh toán = Tổng tiền đơn - số tiền chiết khấu (theo
    // đúng công thức người dùng yêu cầu). kmDiscountAmount=0 nếu không có
    // KM → amount = goodsAmount như cũ, không đổi hành vi hiện tại.
    const amountAfterDiscount = goodsAmount - kmDiscountAmount;

    // Áp dụng phiếu giảm giá (Giai đoạn 3e) nếu khách chọn — ÁP SAU KM Hệ
    // 1 (orderAmount truyền vào là amountAfterDiscount, PHẦN CÒN LẠI sau
    // KM, không phải goodsAmount gốc). 2 loại chiết khấu CỘNG DỒN, không
    // giới hạn chỉ 1 loại (đúng quyết định đã chốt). Canister tự kiểm tra:
    // phiếu tồn tại, đúng email, chưa dùng, còn hạn — #err (bất kỳ lý do
    // gì) → KHÔNG chặn tạo đơn, chỉ đơn giản không áp dụng phiếu.
    let voucherCodeApplied = '';
    let voucherDiscountAmount = 0;
    if (voucherCode && receiverEmail) {
      try {
        const voucherResult = await canister.applyVoucher(tenantId, receiverEmail, voucherCode, amountAfterDiscount);
        if (voucherResult?.ok !== undefined) {
          voucherCodeApplied = voucherCode;
          voucherDiscountAmount = Number(voucherResult.ok);
        }
      } catch (e) {
        console.warn('[create] applyVoucher lỗi (bỏ qua, tạo đơn không phiếu):', e.message);
      }
    }
    const amountAfterVoucher = amountAfterDiscount - voucherDiscountAmount;

    // Không tự đặt đơn Lalamove ở bước tạo đơn (việc đó ở Phần 6/6) — chỉ
    // lưu lại phí ship Lalamove đã báo giá lúc /quote để tham khảo/báo
    // cáo. Tài xế vẫn thanh toán tiền HÀNG trực tiếp với cửa hàng (không
    // đổi — quyết định nghiệp vụ đã thống nhất khi tái cấu trúc luồng
    // này) — QR thanh toán KHÔNG bao gồm phí ship, xem amount bên dưới.
    const ahamoveOrderId = frontendAhamoveOrderId || '';
    const shippingFee = Number(frontendShippingFee) || 0;
    const sharedLinkFromAhamove = '';
    const bookingStatus = 'confirmed';

    // QR chỉ chứa tiền hàng (đã gồm VAT, không phí ship), ĐÃ TRỪ cả 2 loại
    // chiết khấu (KM Hệ 1 + phiếu, nếu có) — đây là số tiền khách thực sự
    // phải trả.
    const amount = amountAfterVoucher;

    // KHÔNG tạo QR Tingee ở đây nữa. QR động chỉ được tạo khi khách bấm
    // 'Thanh toán' trên thẻ đơn trong 'Theo dõi đơn' (POST /order/:id/qr).
    // Các field tingee để trống cho tới khi QR được tạo theo yêu cầu.
    const tingeeQrId = '', tingeeQrAccount = '', tingeeBillId = '', tingeeQrCode = '';
    const sharedLink = sharedLinkFromAhamove;

    // 3. Lưu SQLite
    // TÊN chương trình KM vừa áp dụng (để hiện trên thẻ đơn khách, VD "Giờ
    // Vàng") — applyPromotion chỉ trả MÃ; lấy tên qua getPromotionByCode()
    // (tra ĐÚNG theo mã vừa áp dụng, không lọc theo đang chạy/còn hạn — dùng
    // chung hàm với routes/order-promo-info.js để nhất quán). Lỗi → để trống
    // (thẻ đơn hiện mã thay tên), không chặn tạo đơn.
    let kmProgramName = '';
    if (kmProgramCode) {
      try {
        const found = await canister.getPromotionByCode(tenantId, kmProgramCode);
        const promo = Array.isArray(found) ? found[0] : found;
        if (promo) kmProgramName = String(promo.name || '');
      } catch (e) {
        console.warn('[create] getPromotionByCode lỗi (bỏ qua tên KM):', e.message);
      }
    }

    const insertOrder = db.prepare(`
      INSERT INTO orders (order_id, restaurant_id, cus_name, cus_phone, cus_address, cus_tax_code,
        receiver_email, amount, goods_amount, shipping_fee, tax_total,
        ahamove_order_id, tingee_qr_id, tingee_qr_account, tingee_bill_id, tingee_qr_code, shared_link,
        pickup_code, km_program_code, km_program_name, km_discount_amount, voucher_code, voucher_discount_amount,
        booking_status, payment_status, invoice_status, canister_synced, created_at, updated_at,
        tenant_id, is_counter, cus_lat, cus_lng)
      VALUES (@orderId, @restaurantId, @cusName, @cusPhone, @cusAddress, @cusTaxCode,
        @receiverEmail, @amount, @goodsAmount, @shippingFee, @taxTotal,
        @ahamoveOrderId, @tingeeQrId, @tingeeQrAccount, @tingeeBillId, @tingeeQrCode, @sharedLink,
        @pickupCode, @kmProgramCode, @kmProgramName, @kmDiscountAmount, @voucherCodeApplied, @voucherDiscountAmount,
        @bookingStatus, 'unpaid', 'none', 0, @now, @now,
        @tenantId, @isCounter, @cusLat, @cusLng)
    `);
    insertOrder.run({
      orderId, restaurantId, cusName, cusPhone, cusAddress, cusTaxCode: cusTaxCode || '',
      receiverEmail: receiverEmail || '', amount, goodsAmount, shippingFee, taxTotal,
      ahamoveOrderId, tingeeQrId, tingeeQrAccount, tingeeBillId, tingeeQrCode, sharedLink,
      pickupCode, kmProgramCode, kmProgramName, kmDiscountAmount, voucherCodeApplied, voucherDiscountAmount, bookingStatus, now,
      tenantId, isCounter: isCounterOrder ? 1 : 0, cusLat, cusLng,
    });
    // KM chung do sàn tài trợ? Ghi lại ngay lúc đặt đơn (đối soát dùng sau).
    // Lỗi đọc canister KHÔNG chặn tạo đơn — coi như không tài trợ.
    if (kmProgramCode || voucherCodeApplied) {
      try {
        const funded = await canister.platformFundedPromos();
        const isFunded = (code) => {
          const since = funded.get(`${tenantId}|${code}`);
          return since !== undefined && since <= now;
        };
        const voucherProgram = voucherCodeApplied ? await canister.getVoucherProgram(voucherCodeApplied) : '';
        db.prepare(
          `UPDATE orders SET km_platform_funded = ?, voucher_program_code = ?, voucher_platform_funded = ? WHERE order_id = ?`,
        ).run(
          kmProgramCode && isFunded(kmProgramCode) ? 1 : 0,
          voucherProgram,
          voucherProgram && isFunded(voucherProgram) ? 1 : 0,
          orderId,
        );
      } catch (e) {
        console.warn('[create] không đọc được KM chung do sàn tài trợ:', e.message);
      }
    }

    const insertItem = db.prepare(`
      INSERT INTO order_items (order_id, item_id, name, price, quantity, unit_name, vat_rate)
      VALUES (@orderId, @itemId, @name, @price, @quantity, @unitName, @vatRate)
    `);
    for (const it of items) {
      insertItem.run({
        orderId, itemId: it.itemId, name: it.name, price: it.price,
        quantity: it.quantity, unitName: it.unitName || '', vatRate: it.vatRate || 8,
      });
    }

    // 3b. Upsert khách hàng vào bảng customers (email là khóa chính).
    //     Chỉ lưu khi có email; cập nhật tên/SĐT nếu khách đã tồn tại.
    if (receiverEmail) {
      db.prepare(`
        INSERT INTO customers (email, name, phone, created_at, updated_at)
        VALUES (@email, @name, @phone, @now, @now)
        ON CONFLICT(email) DO UPDATE SET
          name = excluded.name,
          phone = excluded.phone,
          updated_at = excluded.updated_at
      `).run({
        email: receiverEmail,
        name: cusName || '',
        phone: cusPhone || '',
        now,
      });
    }

    // 4. Push canister createOrder (HMAC). Nếu fail → retry queue xử lý.
    let canisterOk = true;
    let canisterError = undefined;
    try {
      const result = await canister.createOrder({
        tenantId, orderId, restaurantId, cusName, cusPhone, cusAddress, cusTaxCode: cusTaxCode || '',
        receiverEmail: receiverEmail || '', items, amount, goodsAmount, shippingFee, taxTotal,
        ahamoveOrderId, tingeeQrId, sharedLink, tingeeQrCode, pickupCode,
        kmDiscountAmount, voucherDiscountAmount,
      });
      if (result?.ok) {
        db.prepare(`UPDATE orders SET canister_synced = 1, updated_at = ? WHERE order_id = ?`)
          .run(Date.now(), orderId);
      } else {
        canisterOk = false;
        canisterError = String(result?.err || 'canister createOrder returned err');
        console.warn('[create] canister createOrder returned err:', result?.err, '— retry queue sẽ xử lý');
      }
    } catch (e) {
      canisterOk = false;
      canisterError = e.message;
      console.error('[create] canister createOrder error:', e.message, '— retry queue sẽ xử lý');
    }

    // 5. Đặt tài xế (đơn giao tận nơi có toạ độ khách): báo giá lại
    // Lalamove + Ahamove, chọn hãng theo cài đặt chung của sàn, hãng đầu lỗi
    // → đặt hãng kia (lib/delivery.js). Chỉ hãng bật cờ an toàn
    // LALAMOVE_AUTO_DISPATCH / AHAMOVE_AUTO_DISPATCH mới đặt tài xế thật.
    // Chạy nền, KHÔNG chặn trả kết quả tạo đơn; lỗi → tick 30s thử lại.
    if (cusLat !== null && cusLng !== null) {
      setImmediate(() => {
        delivery.dispatch(db, orderId).then((r) => {
          if (!r.ok) console.warn('[create] chưa đặt được tài xế:', orderId, r.error);
        }).catch((e) => console.error('[create] dispatch lỗi:', orderId, e.message));
      });
    }

    // Frontend contract: { orderId, ok, error? }
    // ok=true ngay cả khi canister sync fail (đã lưu DB + retry queue sẽ xử lý).
    // Chỉ trả ok=false nếu order thực sự không tạo được (đã return sớm ở trên).
    res.status(201).json({
      orderId,
      ok: true,
      pendingSync: !canisterOk,
      error: canisterOk ? undefined : `canister sync pending: ${canisterError}`,
    });
  } catch (e) {
    next(e);
  }
});

module.exports = router;
