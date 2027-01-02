/* PIT STOP — minimalist die-cast store. Single file: Express API + MongoDB + Razorpay + storefront + admin.
   Setup:  npm i express mongoose bcryptjs jsonwebtoken razorpay
   Env:    MONGO_URI JWT_SECRET RAZORPAY_KEY_ID RAZORPAY_KEY_SECRET ADMIN_EMAIL ADMIN_PASSWORD (PORT optional)
   Run:    node pitstop.js   -> http://localhost:3000   (first start seeds products, coupon PITSTOP10 and the admin) */
const express = require('express'), mongoose = require('mongoose'), bcrypt = require('bcryptjs'), jwt = require('jsonwebtoken'), crypto = require('crypto'), fs = require('fs'), path = require('path'), Razorpay = require('razorpay');
const E = process.env, { Schema } = mongoose, ref = n => ({ type: Schema.Types.ObjectId, ref: n });
const User = mongoose.model('User', new Schema({ name: String, email: { type: String, unique: true, lowercase: true }, phone: String, password: String, role: { type: String, default: 'user' }, address: Object, wishlist: [ref('Product')], resetHash: String, resetExp: Date }, { timestamps: true }));
const Product = mongoose.model('Product', new Schema({ name: String, brand: String, category: String, scale: String, sku: String, material: String, ageRating: String, price: Number, originalPrice: Number, stock: Number, limited: Boolean, isActive: { type: Boolean, default: true }, color: String, image: String, images: [String], description: String }, { timestamps: true }));
const Coupon = mongoose.model('Coupon', new Schema({ code: { type: String, unique: true, uppercase: true }, percent: Number, minOrder: { type: Number, default: 0 }, expiresAt: Date, maxUses: Number, usedCount: { type: Number, default: 0 }, active: { type: Boolean, default: true } }));
const Order = mongoose.model('Order', new Schema({ user: ref('User'), items: [{ product: ref('Product'), name: String, price: Number, qty: Number, preorder: { type: Boolean, default: false } }], address: Object, subtotal: Number, discount: Number, shipping: Number, total: Number, balanceDue: { type: Number, default: 0 }, isPreorder: { type: Boolean, default: false }, coupon: String, deliveryMethod: { type: String, default: 'delivery' }, status: { type: String, default: 'pending' }, courier: String, trackingId: String, trackingUrl: String, deliveredAt: Date, cancellationReason: String, rzp: String, payment: String, paid: { type: Boolean, default: false }, srOrderId: Number, srShipmentId: Number, srAwb: String }, { timestamps: true }));
const Review = mongoose.model('Review', new Schema({ product: ref('Product'), user: ref('User'), name: String, rating: Number, comment: String, verified: { type: Boolean, default: false } }, { timestamps: true }));
const ReturnReq = mongoose.model('ReturnReq', new Schema({ order: ref('Order'), user: ref('User'), reason: String, details: String, status: { type: String, default: 'requested' } }, { timestamps: true }));
const Inquiry = mongoose.model('Inquiry', new Schema({ name: String, email: String, message: String, status: { type: String, default: 'open' } }, { timestamps: true }));

const app = express(); app.use(express.json({ limit: '200kb' })); app.use('/img', express.static(__dirname + '/public/img', { maxAge: '7d' })); app.use(['/car-catalogue', '/car catalogue'], express.static(__dirname + '/public/car catalogue', { maxAge: '7d' })); app.use('/news', express.static(__dirname + '/public/news', { maxAge: '7d' }));
app.get(['/favicon.ico', '/favicon.png'], (q, s) => s.sendFile(__dirname + '/public/img/favicon.png'));
app.get('/robots.txt', (q, s) => s.type('text/plain').send('User-agent: *\nAllow: /\nSitemap: https://www.thepitstop.in/sitemap.xml\n'));
app.get('/sitemap.xml', (q, s) => s.type('application/xml').send('<?xml version="1.0" encoding="UTF-8"?><urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9"><url><loc>https://www.thepitstop.in/</loc><changefreq>weekly</changefreq><priority>1.0</priority></url></urlset>'));
let dbReady;
function connectDb() {
  if (!E.JWT_SECRET || !E.MONGO_URI) throw new Error('Set MONGO_URI and JWT_SECRET');
  if (!dbReady) {
    dbReady = mongoose.connect(E.MONGO_URI).then(async () => {
      const hasOldSeed = await Product.exists({ $or: [{ image: /^\/img\// }, { name: 'Lamborghini Aventador SVJ' }] });
      if (!(await Product.countDocuments()) || hasOldSeed) {
        if (hasOldSeed) await Product.deleteMany({ $or: [{ image: /^\/img\// }, { name: 'Lamborghini Aventador SVJ' }] });
        const P = (name, brand, category, scale, price, originalPrice, stock, color, limited, image) => ({ name, brand, category, scale, price, originalPrice, stock, color, limited: !!limited, image, description: name + ' by ' + brand + ': detailed 1:64 die-cast replica with display base.' });
        const C = (name, brand, category, scale, price, originalPrice, stock, color, limited, file) => P(name, brand, category, scale, price, originalPrice, stock, color, limited, '/car-catalogue/' + encodeURIComponent(file));
        await Product.insertMany([
          C('Toyota Sprinter Trueno (AE86) TRD', 'Pit Stop Diecast', 'JDM Legends', '1:64', 649, 999, 1, '#e65100', 0, 'file_0000000026d89211b1967fbe6a934ec3.png'),
          C('Toyota Sprinter Trueno (AE86) H2 Concept', 'Pit Stop Diecast', 'JDM Legends', '1:64', 649, 999, 2, '#ffffff', 0, 'file_00000000e08c91fa9b1815b59d3a0db4.png'),
          C('Toyota Sprinter Trueno (AE86) Yellow', 'Pit Stop Diecast', 'JDM Legends', '1:64', 649, 999, 1, '#f9a825', 0, 'Toyota Sprinter Trueno AE86 Diecast Display.png'),
          C('2018 Ford Mustang GT #54', 'Ford Performance', 'Muscle Cars', '1:64', 649, 999, 2, '#1565c0', 0, 'file_00000000376c9243a172af152064b5f5.png'),
          C('BMW M4 GT3 #1 Motorsport', 'BMW Motorsport', 'Supercars', '1:64', 699, 999, 0, '#111111', 0, 'WhatsApp Image 2026-12-27 at 18.03.25.jpeg'),
          C('BMW M4 GT3 Sport Mode', 'BMW Motorsport', 'Supercars', '1:64', 699, 999, 2, '#9e9e9e', 0, 'WhatsApp Image 2026-12-27 at 18.03.26.jpeg'),
          C('2017 Ford GT Gulf Edition', 'Gulf Racing', 'Gulf Edition', '1:64', 699, 999, 0, '#4fc3f7', 1, 'WhatsApp Image 2026-12-27 at 18.03.28.jpeg'),
          C('BMW M4 GT3 Gulf Edition', 'Gulf Racing', 'Gulf Edition', '1:64', 699, 999, 8, '#4fc3f7', 1, 'WhatsApp Image 2026-12-27 at 18.03.29.jpeg'),
          C('2018 Ford Mustang GT Gulf', 'Gulf Racing', 'Gulf Edition', '1:64', 649, 999, 2, '#4fc3f7', 1, 'WhatsApp Image 2026-12-27 at 18.03.50.jpeg'),
          C('BMW X5M Driving Experience', 'BMW M', 'Off-Road Machines', '1:64', 649, 999, 2, '#e0e0e0', 0, 'WhatsApp Image 2026-12-27 at 18.03.51.jpeg'),
          C('Volkswagen Amarok #15', 'Volkswagen', 'Off-Road Machines', '1:64', 599, 999, 2, '#76ff03', 0, 'WhatsApp Image 2026-12-27 at 18.03.52.jpeg'),
          C('Nissan GT-R (R35) 50th Anniversary Gulf', 'Gulf Racing', 'Gulf Edition', '1:64', 699, 999, 2, '#4fc3f7', 1, 'WhatsApp Image 2026-12-27 at 18.03.53.jpeg'),
          C('Porsche 911 GT2 RS Gulf Edition', 'Gulf Racing', 'Gulf Edition', '1:64', 699, 999, 3, '#4fc3f7', 1, 'WhatsApp Image 2026-12-27 at 18.03.54.jpeg')
        ]);
        await Coupon.updateOne({ code: 'PITSTOP10' }, { percent: 10, active: true }, { upsert: true });
      } else if (await Product.countDocuments() === 12 && !(await Product.exists({ image: /file_00000000e08c91fa9b1815b59d3a0db4\.png/ }))) {
        await Product.create({ name: 'Toyota Sprinter Trueno (AE86) H2 Concept', brand: 'Pit Stop Diecast', category: 'JDM Legends', scale: '1:64', price: 649, originalPrice: 999, stock: 15, color: '#ffffff', limited: false, image: '/car-catalogue/file_00000000e08c91fa9b1815b59d3a0db4.png', description: 'Toyota Sprinter Trueno (AE86) H2 Concept by Pit Stop Diecast: detailed 1:64 die-cast replica with display base.' });
      }
      if (await Product.exists({ description: /rubber tyres/i })) {
        const rps = await Product.find({ description: /rubber tyres/i });
        for (const rp of rps) { rp.description = rp.description.replace(/detailed die-cast replica with rubber tyres\./i, 'detailed 1:64 die-cast replica with display base.'); await rp.save(); }
      }
      if (await Product.exists({ name: 'Porsche 911 GT2 RS Gulf Edition', stock: 6 }) && await Product.exists({ name: 'BMW M4 GT3 #1 Motorsport', stock: 12 })) {
        const stMap = { 'Toyota Sprinter Trueno (AE86) TRD': 1, 'Toyota Sprinter Trueno (AE86) H2 Concept': 2, 'Toyota Sprinter Trueno (AE86) Yellow': 1, '2018 Ford Mustang GT #54': 2, 'BMW M4 GT3 #1 Motorsport': 0, 'BMW M4 GT3 Sport Mode': 2, '2017 Ford GT Gulf Edition': 0, '2018 Ford Mustang GT Gulf': 2, 'BMW X5M Driving Experience': 2, 'Volkswagen Amarok #15': 2, 'Nissan GT-R (R35) 50th Anniversary Gulf': 2, 'Porsche 911 GT2 RS Gulf Edition': 3 };
        for (const [name, stock] of Object.entries(stMap)) await Product.updateOne({ name }, { stock });
      }
      if (await Product.exists({ originalPrice: { $in: [1000, 1200, 1500] } })) {
        await Product.updateMany({ originalPrice: { $in: [1000, 1200, 1500] } }, { $set: { originalPrice: 999 } });
      }
      const em = (E.ADMIN_EMAIL || '').toLowerCase();
      if (em && E.ADMIN_PASSWORD && !(await User.findOne({ email: em }))) await User.create({ name: 'Admin', email: em, role: 'admin', password: await bcrypt.hash(E.ADMIN_PASSWORD, 12) });
    }).catch(err => { dbReady = null; throw err; });
  }
  return dbReady;
}
app.use('/api', (q, s, n) => { s.set('Cache-Control', 'no-store'); connectDb().then(() => n(), n); });
const w = f => (q, s, n) => Promise.resolve(f(q, s, n)).catch(n), bad = (m, c = 400) => Object.assign(new Error(m), { status: c });
const sign = u => jwt.sign({ id: u._id, role: u.role }, E.JWT_SECRET, { expiresIn: '7d' });
const auth = (q, s, n) => { try { q.u = jwt.verify((q.headers.authorization || '').slice(7), E.JWT_SECRET); n(); } catch { s.status(401).json({ error: 'Please log in' }); } };
const adm = [auth, (q, s, n) => q.u.role === 'admin' ? n() : s.status(403).json({ error: 'Admins only' })];
const pub = u => ({ id: u._id, name: u.name, email: u.email, role: u.role, address: u.address, wishlist: u.wishlist });
const rzpClient = () => {
  if (!E.RAZORPAY_KEY_ID || !E.RAZORPAY_KEY_SECRET) throw bad('Payment gateway not configured', 503);
  return new Razorpay({ key_id: E.RAZORPAY_KEY_ID, key_secret: E.RAZORPAY_KEY_SECRET });
};
let srTok = { token: '', exp: 0 };
const srToken = async (force) => {
  if (!E.SHIPROCKET_API_PASSWORD) throw bad('Shiprocket not configured', 503);
  if (!force && srTok.token && Date.now() < srTok.exp) return srTok.token;
  const r = await fetch('https://apiv2.shiprocket.in/v1/external/auth/login', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ email: E.SHIPROCKET_API_EMAIL || E.SHIPROCKET_EMAIL || 'pitstop.ship@gmail.com', password: E.SHIPROCKET_API_PASSWORD })
  });
  const d = await r.json().catch(() => ({}));
  if (!r.ok || !d.token) throw bad(d.message || 'Shiprocket login failed', 502);
  srTok = { token: d.token, exp: Date.now() + 8 * 86400000 };
  return srTok.token;
};
const srReq = async (path, method = 'GET', body, retry = true) => {
  const tok = await srToken();
  const r = await fetch('https://apiv2.shiprocket.in/v1/external' + path, {
    method,
    headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + tok },
    ...(body ? { body: JSON.stringify(body) } : {})
  });
  if (r.status === 401 && retry) { srTok.token = ''; return srReq(path, method, body, false); }
  const d = await r.json().catch(() => ({}));
  if (!r.ok) throw bad(d.message || (d.errors && JSON.stringify(d.errors)) || 'Shiprocket request failed', r.status >= 400 && r.status < 500 ? 400 : 502);
  return d;
};
const notifyOrder = async (o, u) => {
  if (!E.NTFY_TOPIC && !(E.TELEGRAM_BOT_TOKEN && E.TELEGRAM_CHAT_ID)) return;
  const a = o.address || {}, items = (o.items || []).map(i => `${i.qty}x ${i.name}`).join(', ');
  const mode = o.deliveryMethod === 'pickup' ? (a.line1 || 'Self Pickup') : `Shiprocket (${[a.city, a.pincode].filter(Boolean).join(' ')})`;
  const msg = `New Order #${String(o._id).slice(-6).toUpperCase()}\nTotal: ₹${o.total} · ${mode}\nCustomer: ${a.name || ''} (${a.phone || ''})\nEmail: ${(u && u.email) || ''}\nItems: ${items}\nAddress: ${[a.line1, a.city, a.state, a.pincode].filter(Boolean).join(', ')}`;
  if (E.NTFY_TOPIC) {
    await fetch('https://ntfy.sh/' + encodeURIComponent(E.NTFY_TOPIC), {
      method: 'POST',
      headers: { Title: 'New Order #' + String(o._id).slice(-6).toUpperCase(), Priority: 'high', Tags: 'package,car' },
      body: msg
    });
  }
  if (E.TELEGRAM_BOT_TOKEN && E.TELEGRAM_CHAT_ID) {
    await fetch(`https://api.telegram.org/bot${E.TELEGRAM_BOT_TOKEN}/sendMessage`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ chat_id: E.TELEGRAM_CHAT_ID, text: msg })
    });
  }
};
const srPushOrder = async (o, email) => {
  const parts = String((o.address && o.address.name) || 'Customer').trim().split(/\s+/);
  const d = await srReq('/orders/create/adhoc', 'POST', {
    order_id: String(o._id),
    order_date: new Date(o.createdAt || Date.now()).toISOString().slice(0, 16).replace('T', ' '),
    pickup_location: E.SHIPROCKET_PICKUP || 'home',
    billing_customer_name: parts[0] || 'Customer',
    billing_last_name: parts.slice(1).join(' ') || '.',
    billing_address: (o.address && o.address.line1) || '',
    billing_city: (o.address && o.address.city) || '',
    billing_pincode: (o.address && o.address.pincode) || '',
    billing_state: (o.address && o.address.state) || '',
    billing_country: 'India',
    billing_email: email || 'customer@thepitstop.in',
    billing_phone: (o.address && o.address.phone) || '',
    shipping_is_billing: true,
    order_items: (o.items || []).map(i => ({ name: i.name, sku: String(i.product || i.name).slice(0, 40), units: i.qty, selling_price: i.price })),
    payment_method: 'Prepaid',
    sub_total: o.total,
    length: 20, breadth: 12, height: 10, weight: 0.5
  });
  if (d.order_id) o.srOrderId = d.order_id;
  if (d.shipment_id) o.srShipmentId = d.shipment_id;
  if (d.awb_code) { o.srAwb = d.awb_code; o.trackingId = d.awb_code; o.trackingUrl = 'https://shiprocket.co/tracking/' + d.awb_code; }
  await o.save();
  return d;
};
let srPickupPin = '';
const srGetPickupPin = async () => {
  if (E.SHIPROCKET_PICKUP_PIN) return E.SHIPROCKET_PICKUP_PIN;
  if (srPickupPin) return srPickupPin;
  const d = await srReq('/settings/company/pickup');
  const list = (d && d.data && d.data.shipping_address) || [];
  const target = (E.SHIPROCKET_PICKUP || 'home').toLowerCase();
  const hit = list.find(x => String(x.pickup_location || '').toLowerCase() === target) || list[0];
  if (hit && hit.pin_code) srPickupPin = String(hit.pin_code);
  return srPickupPin;
};
const srShippingRate = async (pincode, netSubtotal, method = 'delivery') => {
  if (method === 'pickup') return { shipping: 0, courier: 'Self Pickup', etd: 'Local handover', free: true };
  if (netSubtotal >= 2999) return { shipping: 0, courier: 'Free Shipping', etd: '', free: true };
  if (!/^[1-9]\d{5}$/.test(String(pincode || ''))) return { shipping: 0, pending: true };
  if (!E.SHIPROCKET_API_PASSWORD) return { shipping: 99, courier: 'Standard Shipping', etd: '' };
  try {
    const pp = await srGetPickupPin();
    if (!pp) return { shipping: 99, courier: 'Standard Shipping', etd: '' };
    const r = await srReq(`/courier/serviceability/?pickup_postcode=${encodeURIComponent(pp)}&delivery_postcode=${encodeURIComponent(String(pincode))}&cod=0&weight=0.5`);
    const list = (r && r.data && r.data.available_courier_companies) || [];
    const best = list.filter(c => Number(c.rate) > 0).sort((a, b) => Number(a.rate) - Number(b.rate))[0];
    if (best) return { shipping: Math.ceil(Number(best.rate)), courier: best.courier_name || 'Shiprocket', etd: best.etd || '' };
  } catch (e) { console.error('Shiprocket rate error:', e.message); }
  return { shipping: 99, courier: 'Standard Shipping', etd: '' };
};
const rl = {}; const limit = (q, s, n) => { const k = q.ip, t = Date.now(); rl[k] = (rl[k] || []).filter(x => t - x < 9e5); if (rl[k].push(t) > 40) return s.status(429).json({ error: 'Too many attempts' }); n(); };

app.post('/api/auth/register', limit, w(async (q, s) => { const { name, email, password } = q.body; if (!name || !/^\S+@\S+\.\S+$/.test(email || '') || (password || '').length < 8) throw bad('Name, valid email and 8+ character password required'); if (await User.findOne({ email })) throw bad('Email already registered', 409); const u = await User.create({ name, email, password: await bcrypt.hash(password, 12) }); s.json({ token: sign(u), user: pub(u) }); }));
app.post('/api/auth/login', limit, w(async (q, s) => { const u = await User.findOne({ email: String(q.body.email || '').toLowerCase() }); if (!u || !(await bcrypt.compare(q.body.password || '', u.password))) throw bad('Wrong email or password', 401); s.json({ token: sign(u), user: pub(u) }); }));
app.post('/api/auth/google', limit, w(async (q, s) => {
  if (!E.GOOGLE_CLIENT_ID) throw bad('Google login not configured', 503);
  const cred = String(q.body.credential || '');
  if (!cred) throw bad('Missing Google credential');
  const r = await fetch('https://oauth2.googleapis.com/tokeninfo?id_token=' + encodeURIComponent(cred));
  const g = await r.json().catch(() => ({}));
  if (!r.ok || g.aud !== E.GOOGLE_CLIENT_ID || (g.email_verified !== true && g.email_verified !== 'true') || !g.email) throw bad('Google verification failed', 401);
  const email = String(g.email).toLowerCase();
  let u = await User.findOne({ email });
  if (!u) u = await User.create({ name: String(g.name || email.split('@')[0]).slice(0, 80), email, password: await bcrypt.hash(crypto.randomBytes(24).toString('hex'), 12) });
  s.json({ token: sign(u), user: pub(u) });
}));
app.post('/api/auth/forgot', limit, w(async (q, s) => { const u = await User.findOne({ email: String(q.body.email || '').toLowerCase() }); if (u) { const t = crypto.randomBytes(32).toString('hex'); u.resetHash = crypto.createHash('sha256').update(t).digest('hex'); u.resetExp = Date.now() + 36e5; await u.save(); console.log('[reset link] /#/reset/' + t); /* TODO: email it */ } s.json({ ok: 1 }); }));
app.post('/api/auth/reset', limit, w(async (q, s) => { if ((q.body.password || '').length < 8) throw bad('8+ characters please'); const u = await User.findOne({ resetHash: crypto.createHash('sha256').update(q.body.token || '').digest('hex'), resetExp: { $gt: Date.now() } }); if (!u) throw bad('Link invalid or expired'); u.password = await bcrypt.hash(q.body.password, 12); u.resetHash = u.resetExp = undefined; await u.save(); s.json({ ok: 1 }); }));
app.get('/api/me', auth, w(async (q, s) => s.json(pub(await User.findById(q.u.id)))));
app.put('/api/me', auth, w(async (q, s) => { const u = await User.findById(q.u.id); if (q.body.name) u.name = String(q.body.name).slice(0, 80); u.address = q.body.address; await u.save(); s.json(pub(u)); }));
app.post('/api/wish/:id', auth, w(async (q, s) => { const u = await User.findById(q.u.id), has = u.wishlist.some(x => String(x) === q.params.id); u.wishlist = has ? u.wishlist.filter(x => String(x) !== q.params.id) : [...u.wishlist, q.params.id]; await u.save(); s.json(u.wishlist); }));
app.get('/api/products', w(async (q, s) => { const f = {}; if (!q.query.all) f.isActive = { $ne: false }; if (q.query.category) f.category = String(q.query.category); if (q.query.limited) f.limited = true; if (q.query.ids) f._id = { $in: String(q.query.ids).split(',') }; if (q.query.q) f.name = new RegExp(String(q.query.q).replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'i'); s.json(await Product.find(f).sort('-createdAt')); }));
app.get('/api/products/:id', w(async (q, s) => { const p = await Product.findById(q.params.id); if (!p) throw bad('Not found', 404); s.json(p); }));
app.get('/api/products/:id/reviews', w(async (q, s) => s.json(await Review.find({ product: q.params.id }).sort('-createdAt'))));
app.post('/api/products/:id/reviews', auth, w(async (q, s) => {
  const rating = Math.max(1, Math.min(5, Math.round(+q.body.rating || 5))), comment = String(q.body.comment || '').trim().slice(0, 600);
  const [u, bought] = await Promise.all([User.findById(q.u.id), Order.exists({ user: q.u.id, paid: true, 'items.product': q.params.id })]);
  if (!bought) throw bad('Only verified buyers of this product can leave a rating', 403);
  const existing = await Review.findOne({ product: q.params.id, user: q.u.id });
  if (existing) { existing.rating = rating; if (comment) existing.comment = comment; existing.verified = true; await existing.save(); return s.json(existing); }
  s.json(await Review.create({ product: q.params.id, user: q.u.id, name: u ? u.name : 'Collector', rating, comment, verified: true }));
}));
const normImg = v => {
  const s = (v || '').trim();
  if (!s || /^(https?:\/\/|\/|data:)/i.test(s)) return s;
  if (/^\.?\/?(public\/)?car[- ]catalogue\//i.test(s)) return '/car-catalogue/' + encodeURI(s.replace(/^\.?\/?(public\/)?car[- ]catalogue\//i, ''));
  const f = s.replace(/^\.?\/?(public\/)?img\//i, '');
  if (fs.existsSync(path.join(__dirname, 'public', 'car catalogue', f))) return '/car-catalogue/' + encodeURI(f);
  return '/img/' + encodeURI(f);
};
app.post('/api/products', adm, w(async (q, s) => { if (q.body && 'image' in q.body) q.body.image = normImg(q.body.image); return s.json(await Product.create(q.body)); }));
app.put('/api/products/:id', adm, w(async (q, s) => { if (q.body && 'image' in q.body) q.body.image = normImg(q.body.image); return s.json(await Product.findByIdAndUpdate(q.params.id, q.body, { new: true })); }));
app.delete('/api/products/:id', adm, w(async (q, s) => { await Product.findByIdAndDelete(q.params.id); s.json({ ok: 1 }); }));
async function checkCoupon(code, subtotal) {
  if (!code) return null;
  const c = await Coupon.findOne({ code: String(code).trim().toUpperCase(), active: true });
  if (!c) throw bad('Invalid code');
  if (c.expiresAt && c.expiresAt < new Date()) throw bad('Coupon expired');
  if (c.maxUses && c.usedCount >= c.maxUses) throw bad('Coupon usage limit reached');
  if (subtotal != null && c.minOrder && subtotal < c.minOrder) throw bad('Minimum order ₹' + c.minOrder + ' required');
  return c;
}
async function price(items, code, pincode, deliveryMethod = 'delivery') {
  const ps = await Product.find({ _id: { $in: items.map(i => i.id) } });
  const lines = items.map(i => {
    const p = ps.find(x => String(x._id) === String(i.id)); if (!p) throw bad('An item in your cart no longer exists');
    const preorder = p.stock < 1;
    const qty = Math.max(1, Math.min(preorder ? 5 : 10, +i.qty || 1));
    if (!preorder && p.stock < qty) throw bad(p.name + ': only ' + p.stock + ' left');
    return { product: p._id, name: p.name, price: p.price, qty, preorder };
  });
  const subtotal = lines.reduce((a, l) => a + l.price * l.qty, 0), c = code ? await checkCoupon(code, subtotal) : null, discount = c ? Math.round(subtotal * c.percent / 100) : 0;
  const netFull = subtotal - discount, hasPreorder = lines.some(l => l.preorder);
  const dueRaw = lines.reduce((a, l) => a + (l.preorder ? Math.round(l.price * 0.3) : l.price) * l.qty, 0);
  const dueNow = hasPreorder ? Math.round(dueRaw * (subtotal ? netFull / subtotal : 1)) : netFull;
  const balanceDue = Math.max(0, netFull - dueNow);
  const rate = await srShippingRate(pincode, dueNow, deliveryMethod);
  const shipping = rate.shipping || 0;
  return { lines, subtotal, discount, dueNow, balanceDue, isPreorder: hasPreorder, shipping, total: dueNow + shipping, coupon: c ? c.code : undefined };
}
app.get('/api/shipping/rate', w(async (q, s) => s.json(await srShippingRate(q.query.pincode, +q.query.subtotal || 0, q.query.method === 'pickup' ? 'pickup' : 'delivery'))));
app.post('/api/coupon', w(async (q, s) => { const c = await checkCoupon(q.body.code, q.body.subtotal); s.json({ code: c.code, percent: c.percent, minOrder: c.minOrder || 0 }); }));
app.post('/api/orders', auth, w(async (q, s) => {
  const { items, code, address: a = {}, deliveryMethod: dm } = q.body; if (!items || !items.length) throw bad('Cart is empty');
  const deliveryMethod = dm === 'pickup' ? 'pickup' : 'delivery';
  if (!a.name || !/^[6-9]\d{9}$/.test(a.phone || '')) throw bad('Enter a valid name and 10-digit mobile');
  if (deliveryMethod === 'delivery' && (!a.line1 || !a.city || !a.state || !/^[1-9]\d{5}$/.test(a.pincode || ''))) throw bad('Enter a valid address and 6-digit PIN code');
  const rzp = rzpClient();
  const p = await price(items, code, a.pincode, deliveryMethod);
  const amountPaise = Math.round(p.total * 100);
  if (amountPaise < 100) throw bad('Minimum order amount is ₹1');
  const oid = new mongoose.Types.ObjectId();
  let rzpOrder;
  try {
    rzpOrder = await rzp.orders.create({ amount: amountPaise, currency: 'INR', receipt: String(oid) });
  } catch (e) {
    const sc = e && e.statusCode === 401 ? 401 : 500;
    throw bad((e && e.error && e.error.description) || e.message || 'Razorpay order creation failed', sc);
  }
  const pickLoc = ['Udupi', 'Mangalore', 'Vittla'].includes(a.pickupLocation) ? a.pickupLocation : 'Udupi';
  const addr = deliveryMethod === 'pickup' ? { name: a.name, phone: a.phone, line1: 'Self Pickup — ' + pickLoc, city: pickLoc, state: 'Karnataka', pincode: a.pincode || '', pickupLocation: pickLoc } : a;
  const o = await Order.create({ _id: oid, user: q.u.id, items: p.lines, address: addr, subtotal: p.subtotal, discount: p.discount, shipping: p.shipping, total: p.total, balanceDue: p.balanceDue, isPreorder: p.isPreorder, coupon: p.coupon, deliveryMethod, rzp: rzpOrder.id });
  s.json({ orderId: o._id, rzpOrderId: rzpOrder.id, amount: rzpOrder.amount, currency: rzpOrder.currency, keyId: E.RAZORPAY_KEY_ID });
}));
app.post('/api/orders/verify', auth, w(async (q, s) => {
  if (!E.RAZORPAY_KEY_ID || !E.RAZORPAY_KEY_SECRET) throw bad('Payment gateway not configured', 503);
  const { orderId, razorpay_order_id, razorpay_payment_id, razorpay_signature } = q.body || {};
  if (!orderId || !razorpay_order_id || !razorpay_payment_id || !razorpay_signature) throw bad('Missing payment verification fields', 400);
  const o = await Order.findOne({ _id: orderId, user: q.u.id }); if (!o) throw bad('Order not found', 404);
  if (o.paid) return s.json(o);
  if (o.rzp !== razorpay_order_id) throw bad('Order mismatch', 400);
  const expected = crypto.createHmac('sha256', E.RAZORPAY_KEY_SECRET).update(razorpay_order_id + '|' + razorpay_payment_id).digest('hex');
  const sigBuf = Buffer.from(String(razorpay_signature), 'utf8'), expBuf = Buffer.from(expected, 'utf8');
  if (sigBuf.length !== expBuf.length || !crypto.timingSafeEqual(sigBuf, expBuf)) throw bad('Invalid payment signature', 400);
  o.paid = true; o.status = 'confirmed'; o.payment = String(razorpay_payment_id); await o.save();
  for (const i of o.items) if (!i.preorder) await Product.updateOne({ _id: i.product, stock: { $gte: i.qty } }, { $inc: { stock: -i.qty } });
  if (o.coupon) await Coupon.updateOne({ code: o.coupon }, { $inc: { usedCount: 1 } });
  if (E.SHIPROCKET_API_PASSWORD && o.deliveryMethod !== 'pickup') { try { const u = await User.findById(q.u.id); await srPushOrder(o, u && u.email); } catch (e) { console.error('Shiprocket auto-create:', e.message); } }
  notifyOrder(o, await User.findById(q.u.id).catch(() => null)).catch(e => console.error('Notify:', e.message));
  s.json(o);
}));
app.get('/api/orders/mine', auth, w(async (q, s) => s.json(await Order.find({ user: q.u.id, paid: true }).sort('-createdAt'))));
app.get('/api/orders/:id', auth, w(async (q, s) => {
  const o = await Order.findOne({ _id: q.params.id, ...(q.u.role === 'admin' ? {} : { user: q.u.id }) });
  if (!o) throw bad('Not found', 404);
  let srActivities = [], srStatus = '';
  if (o.srShipmentId && E.SHIPROCKET_API_PASSWORD && o.status !== 'delivered' && o.status !== 'cancelled') {
    try {
      const tr = await srReq('/courier/track/shipment/' + o.srShipmentId);
      const td = tr && tr.tracking_data;
      const st0 = td && td.shipment_track && td.shipment_track[0];
      if (st0) {
        let dirty = false;
        if (st0.awb_code && !o.trackingId) { o.srAwb = st0.awb_code; o.trackingId = st0.awb_code; dirty = true; }
        if (st0.courier_name && o.courier !== st0.courier_name) { o.courier = st0.courier_name; dirty = true; }
        const tUrl = (td && td.track_url) || (st0.awb_code ? 'https://shiprocket.co/tracking/' + st0.awb_code : '');
        if (tUrl && o.trackingUrl !== tUrl) { o.trackingUrl = tUrl; dirty = true; }
        srStatus = String(st0.current_status || '');
        if (/deliver/i.test(srStatus) && o.status !== 'delivered') { o.status = 'delivered'; o.deliveredAt = new Date(); dirty = true; }
        else if (/transit|ship|pickup|dispatch|out for delivery/i.test(srStatus) && ['confirmed', 'packed'].includes(o.status)) { o.status = 'shipped'; dirty = true; }
        else if (/manifest|ready|awb|pack/i.test(srStatus) && o.status === 'confirmed') { o.status = 'packed'; dirty = true; }
        else if (/cancel/i.test(srStatus) && o.status !== 'cancelled') { o.status = 'cancelled'; dirty = true; }
        if (dirty) await o.save();
        srActivities = Array.isArray(td.shipment_track_activities) ? td.shipment_track_activities.slice(0, 6) : [];
      }
    } catch {}
  }
  s.json({ ...o.toObject(), srStatus, srActivities });
}));
app.post('/api/returns', auth, w(async (q, s) => {
  const o = await Order.findOne({ _id: q.body.orderId, user: q.u.id, paid: true }); if (!o) throw bad('Order not found', 404);
  if (o.deliveredAt && (Date.now() - new Date(o.deliveredAt).getTime()) > 24 * 3600 * 1000) throw bad('Return window closed (within 24 hours of delivery)');
  const reason = String(q.body.reason || '').trim(); if (!reason) throw bad('Reason required');
  s.json(await ReturnReq.create({ order: o._id, user: q.u.id, reason, details: String(q.body.details || '').slice(0, 600) }));
}));
app.post('/api/inquiries', limit, w(async (q, s) => {
  const { name, email, message } = q.body;
  if (!name || !/^\S+@\S+\.\S+$/.test(email || '') || !(message || '').trim()) throw bad('Name, valid email and message required');
  s.json(await Inquiry.create({ name: String(name).slice(0, 80), email, message: String(message).slice(0, 1000) }));
}));
app.get('/api/admin/all', adm, w(async (q, s) => { const [orders, customers, coupons, returns, inquiries] = await Promise.all([Order.find({ paid: true }).populate('user', 'name email').sort('-createdAt'), User.find({ role: 'user' }).select('name email createdAt'), Coupon.find(), ReturnReq.find().populate('user', 'name email').sort('-createdAt'), Inquiry.find().sort('-createdAt')]); s.json({ orders, customers, coupons, returns, inquiries, revenue: orders.reduce((a, o) => a + o.total, 0) }); }));
app.patch('/api/admin/orders/:id', adm, w(async (q, s) => {
  const u = {};
  if (q.body.status) { if (!['confirmed', 'packed', 'shipped', 'delivered', 'cancelled'].includes(q.body.status)) throw bad('Bad status'); u.status = q.body.status; if (q.body.status === 'delivered') u.deliveredAt = new Date(); }
  if (q.body.courier != null) u.courier = String(q.body.courier);
  if (q.body.trackingId != null) u.trackingId = String(q.body.trackingId);
  if (q.body.trackingUrl != null) u.trackingUrl = String(q.body.trackingUrl);
  s.json(await Order.findByIdAndUpdate(q.params.id, u, { new: true }));
}));
app.post('/api/admin/orders/:id/shiprocket', adm, w(async (q, s) => {
  const o = await Order.findById(q.params.id).populate('user', 'email');
  if (!o) throw bad('Order not found', 404);
  if (!o.srOrderId) await srPushOrder(o, o.user && o.user.email);
  if (o.srShipmentId && !o.srAwb) {
    const awb = await srReq('/courier/assign/awb', 'POST', { shipment_id: o.srShipmentId }).catch(() => null);
    const d = awb && awb.response && awb.response.data;
    if (d && d.awb_code) {
      o.srAwb = d.awb_code;
      o.courier = d.courier_name || o.courier || 'Shiprocket';
      o.trackingId = d.awb_code;
      o.trackingUrl = 'https://shiprocket.co/tracking/' + d.awb_code;
      if (o.status === 'confirmed' || o.status === 'packed') o.status = 'shipped';
      await o.save();
    }
  }
  s.json(o);
}));
app.patch('/api/admin/returns/:id', adm, w(async (q, s) => { if (!['requested', 'approved', 'rejected', 'refunded'].includes(q.body.status)) throw bad('Bad status'); s.json(await ReturnReq.findByIdAndUpdate(q.params.id, { status: q.body.status }, { new: true })); }));
app.post('/api/admin/coupons', adm, w(async (q, s) => s.json(await Coupon.create({ code: String(q.body.code || '').trim().toUpperCase(), percent: Math.min(90, +q.body.percent || 10), minOrder: Math.max(0, +q.body.minOrder || 0), ...(q.body.expiresAt ? { expiresAt: new Date(/^\d{4}-\d{2}-\d{2}$/.test(q.body.expiresAt) ? q.body.expiresAt + 'T23:59:59' : q.body.expiresAt) } : {}), ...(q.body.maxUses ? { maxUses: +q.body.maxUses } : {}) }))));
app.delete('/api/admin/coupons/:id', adm, w(async (q, s) => { await Coupon.findByIdAndDelete(q.params.id); s.json({ ok: 1 }); }));

const CSS = `*{box-sizing:border-box;-webkit-tap-highlight-color:transparent}html{scroll-behavior:smooth;overflow-x:clip}body{margin:0;min-height:100dvh;display:flex;flex-direction:column;overflow-x:clip;font:15px/1.6 system-ui,-apple-system,Segoe UI,sans-serif;color:#111;background:#fff}a{color:inherit}button,a,input,select{touch-action:manipulation}
header{display:flex;align-items:center;gap:28px;padding:18px 2vw 18px 5vw;border-bottom:1px solid #e5e5e5;position:sticky;top:0;z-index:10;background:rgba(255,255,255,.94);color:#111;backdrop-filter:blur(8px);flex-wrap:wrap}
.logo{font-weight:700;letter-spacing:.2em;text-decoration:none;color:#111}header nav{display:flex;gap:20px;margin-left:auto;flex-wrap:wrap;align-items:center}header nav a{text-decoration:none;color:#555}header nav a:hover{color:#111}.nav-ico{position:relative;display:inline-flex;align-items:center}#who{display:inline-flex;align-items:center;gap:inherit}.nav-ico img{width:20px;height:20px;object-fit:contain;display:block;filter:brightness(0);opacity:.82;transition:opacity .15s,transform .15s}.nav-ico img[src*="icon-wish"]{width:14px;height:14px}.nav-ico img[src*="icon-shop"]{width:22px;height:22px}.nav-ico img[src*="icon-user"]{width:22px;height:22px}.nav-ico img[src*="icon-cart"]{width:22px;height:22px}.nav-ico:hover img{opacity:1;transform:scale(1.08)}.nav-cc{position:absolute;top:-6px;right:-8px;min-width:16px;height:16px;padding:0 4px;display:none;place-items:center;font-size:10px;font-weight:700;background:#c8102e;color:#fff;border-radius:999px;line-height:1}.nav-user{position:relative;display:inline-flex;align-items:center}.nav-pop{position:absolute;top:calc(100% + 10px);right:0;min-width:200px;background:#fff;color:#111;border:1px solid #e5e5e5;border-radius:12px;padding:12px 14px;box-shadow:0 12px 32px rgba(0,0,0,.1);opacity:0;pointer-events:none;transform:translateY(4px);transition:opacity .15s,transform .15s;z-index:30;text-align:left}.nav-pop b{display:block;font-size:14px;font-weight:600;margin-bottom:2px}.nav-pop span{display:block;font-size:12px;color:#666;line-height:1.45;word-break:break-word}.nav-user:hover .nav-pop,.nav-user:focus-within .nav-pop{opacity:1;pointer-events:auto;transform:none}
main{flex:1;width:100%;max-width:1100px;margin:0 auto;padding:6vh 5vw}main>*{animation:pgIn .24s ease-out both}@keyframes pgIn{from{opacity:0;transform:translateY(6px)}to{opacity:1;transform:none}}
h1{font-size:clamp(34px,7vw,80px);line-height:1.02;font-weight:600;letter-spacing:-.03em;margin:0 0 24px}h2{font-weight:600;font-size:24px;margin:48px 0 16px}
.btn{display:inline-block;background:#111;color:#fff;border:1px solid #111;padding:12px 26px;text-decoration:none;cursor:pointer;font:inherit;border-radius:99px}.btn:hover{background:#2b2b2b;border-color:#2b2b2b;color:#fff}.btn.o{background:#fff;color:#111;border-color:#d4d4d4}.btn.o:hover{border-color:#111;background:#fff;color:#111}.btn:disabled{opacity:.3}
.grid{display:grid;grid-template-columns:repeat(auto-fill,minmax(min(100%,230px),1fr));gap:40px 24px}.card{text-decoration:none}.img{aspect-ratio:1;display:grid;place-items:center;font-size:64px;background:#fff;padding:12px;margin-bottom:10px;overflow:hidden}.img img{width:100%;height:100%;object-fit:contain}.img:has(img){background:#fff}
.card small,.muted{color:#666}.card:hover .img{background:#1a1a1a}.tag{font-size:11px;letter-spacing:.1em;text-transform:uppercase;color:#c8102e}.chips a{margin-right:18px;color:#666;text-decoration:none}.chips a.on{color:#111;border-bottom:1px solid #111}
.row{display:flex;gap:14px;align-items:center;flex-wrap:wrap;padding:14px 0;border-bottom:1px solid #ececec}.row>:first-child{flex:1 1 200px}input,select{font:inherit;padding:10px 12px;border:1px solid #dcdcdc;background:#fff;color:#111;width:100%;border-radius:10px}input:focus,select:focus{outline:2px solid #111;border-color:transparent}
form{display:grid;gap:14px;max-width:460px}label{display:grid;gap:4px;font-size:12px;text-transform:uppercase;letter-spacing:.08em;color:#666}.q{width:70px}.pd{display:grid;grid-template-columns:1fr 1fr;gap:6vw}.err{color:#c8102e}
.steps{display:flex;gap:6px;margin:8px 0;flex-wrap:wrap}.steps i{font-style:normal;font-size:12px;padding:2px 10px;border:1px solid #333;color:#888}.steps i.on{background:#fff;color:#000;border-color:#fff}
.auth-wrap{width:100vw;margin-left:calc(50% - 50vw);margin-top:-6vh;margin-bottom:-6vh;padding:6vh 5vw;min-height:74vh;background:#fff;color:#111;display:grid;place-items:center}
.auth-card{width:min(410px,100%);background:#fff;border:1px solid #e6e6e6;border-radius:16px;padding:clamp(28px,5vw,42px);box-shadow:0 20px 50px rgba(0,0,0,.06)}
.auth-card h1{font-size:clamp(26px,4.5vw,32px);margin:0 0 24px;letter-spacing:-.02em;color:#111;text-align:center}
.auth-card form{max-width:none;gap:16px}
.auth-card label{color:#666;font-size:11px;letter-spacing:.1em;gap:6px}
.auth-card input{background:#fafafa;border:1px solid #dcdcdc;border-radius:8px;padding:12px 14px;color:#111;transition:border-color .15s,background .15s}
.auth-card input:focus{outline:none;border-color:#111;background:#fff}
.auth-card .btn{width:100%;background:#111;border-color:#111;color:#fff;font-weight:600;border-radius:8px;padding:13px 20px;transition:background .15s}
.auth-card .btn:hover{background:#2b2b2b;border-color:#2b2b2b}
.auth-card .err{color:#c00;margin:0;font-size:13px}
.auth-div{display:flex;align-items:center;gap:12px;color:#888;font-size:11px;text-transform:uppercase;letter-spacing:.12em;margin:20px 0}
.auth-div::before,.auth-div::after{content:'';flex:1;height:1px;background:#eaeaea}
.auth-g{display:flex;justify-content:center;min-height:42px}
.auth-links{display:flex;justify-content:center;gap:16px;flex-wrap:wrap;margin:22px 0 0;font-size:13px;color:#777}
.auth-links a{color:#111;text-decoration:none;border-bottom:1px solid transparent;transition:border-color .15s}
.auth-links a:hover{border-bottom-color:#111}
.acc-page{--red:#c8102e;--ink:#111;--mut:#707070;--line:#ececec;--soft:#f6f6f6;--ok:#1f8a4c;--yel:#ffe500;width:100vw;margin-left:calc(50% - 50vw);margin-top:-6vh;margin-bottom:-6vh;background:#fff;color:var(--ink);min-height:76vh;font:400 15px/1.55 "Instrument Sans",system-ui,-apple-system,"Segoe UI",sans-serif;-webkit-font-smoothing:antialiased}
.acc-inner{max-width:920px;margin:0 auto;padding:36px clamp(20px,5vw,40px) 72px}
.acc-top{display:flex;align-items:center;justify-content:space-between;gap:16px;flex-wrap:wrap;margin-bottom:18px}
.acc-me{display:flex;align-items:center;gap:12px}
.acc-av{width:40px;height:40px;border-radius:50%;background:var(--ink);color:#fff;display:grid;place-items:center;font-weight:600;font-size:15px;border:1px solid var(--line);flex:none}
.acc-me h1{font-size:16px;font-weight:600;margin:0;line-height:1.25;color:var(--ink);letter-spacing:0}
.acc-me span{display:block;color:var(--mut);font-size:12px;line-height:1.3}
.acc-tabs{display:flex;justify-content:center;gap:34px;border-bottom:1px solid var(--line);overflow-x:auto;overflow-y:hidden;scrollbar-width:none;margin-bottom:36px}
.acc-tabs::-webkit-scrollbar{display:none}
.acc-tabs button,.acc-tabs a{border:0;background:none;padding:14px 0;color:var(--mut);white-space:nowrap;border-bottom:2px solid transparent;margin-bottom:-1px;font:inherit;cursor:pointer;text-decoration:none}
.acc-tabs button:hover,.acc-tabs a:hover{color:var(--ink)}
.acc-tabs button[aria-current]{color:var(--ink);font-weight:600;border-bottom-color:var(--ink)}
.acc-stats{display:grid;grid-template-columns:repeat(3,1fr);gap:16px;margin:0 0 48px}
.acc-stat{background:var(--soft);border:1px solid transparent;border-radius:16px;padding:24px 26px;text-align:center;cursor:pointer;font:inherit;width:100%;transition:border-color .15s,transform .15s}
.acc-stat:hover{border-color:#d8d8d8;transform:translateY(-1px)}
.acc-stat b{display:block;font-size:36px;font-weight:500;letter-spacing:-.02em;line-height:1.1;color:var(--ink)}
.acc-stat span{color:var(--mut);font-size:14px}
.acc-block{margin-bottom:44px}
.acc-bhead{display:flex;justify-content:space-between;align-items:baseline;margin-bottom:14px}
.acc-page h1{font-size:24px;font-weight:600;margin:0 0 4px;color:var(--ink);letter-spacing:-.02em}
.acc-page h2{font-size:20px;font-weight:600;margin:0 0 12px;color:var(--ink);letter-spacing:-.01em}
.acc-bhead h2{margin:0}
.acc-link{border:0;background:none;padding:0;font:inherit;color:var(--mut);font-size:14px;text-decoration:underline;text-underline-offset:4px;text-decoration-color:var(--line);cursor:pointer}
.acc-link:hover{color:var(--ink);text-decoration-color:var(--ink)}
.acc-tbl{width:100%;border-collapse:collapse}
.acc-tbl th{text-align:left;font-weight:400;color:var(--mut);font-size:13px;padding:10px 12px 10px 0;border-bottom:1px solid var(--line)}
.acc-tbl td{padding:18px 12px 18px 0;border-bottom:1px solid var(--line)}
.acc-tbl th:last-child,.acc-tbl td:last-child{text-align:right;padding-right:0}
.acc-tbl td.id,.acc-tbl td.tot{font-weight:500}
.acc-tbl td.id a{color:var(--ink);text-decoration:none}.acc-tbl td.id a:hover{text-decoration:underline}
.acc-status{display:inline-flex;align-items:center;gap:6px;color:var(--ok);font-size:14px;text-transform:capitalize}
.acc-status::before{content:"";width:6px;height:6px;border-radius:50%;background:currentColor}
.acc-status.warn{color:#b45309}.acc-status.bad{color:var(--red)}
.acc-addr{display:flex;align-items:center;justify-content:space-between;gap:20px;flex-wrap:wrap;border:1px solid var(--line);border-radius:16px;padding:24px 26px}
.acc-addr p{margin:0;color:var(--mut)}.acc-addr strong{display:block;color:var(--ink);font-weight:500;margin-bottom:2px}
.acc-pillbtn{display:inline-block;padding:10px 22px;border-radius:99px;background:var(--ink);color:#fff;font-weight:500;font-size:14px;border:1px solid var(--ink);cursor:pointer;font-family:inherit;text-decoration:none;transition:opacity .15s}
.acc-pillbtn:hover{opacity:.82}
.acc-outwrap{text-align:center;margin-top:8px}
.acc-outlink{border:0;background:none;color:var(--red);font:inherit;font-size:14px;cursor:pointer;padding:6px 12px}
.acc-outlink:hover{text-decoration:underline}
.acc-sub{color:var(--mut);margin:0 0 20px}
.acc-card{border:1px solid var(--line);border-radius:16px;padding:20px;background:#fff}
.acc-grid{display:grid;gap:14px}.acc-g2{grid-template-columns:repeat(2,1fr)}.acc-g3{grid-template-columns:repeat(3,1fr)}
.acc-btn{border:1px solid var(--ink);background:var(--ink);color:#fff;border-radius:99px;padding:9px 18px;font:inherit;cursor:pointer;text-decoration:none;display:inline-block;text-align:center}
.acc-btn.red{background:var(--red);border-color:var(--red)}.acc-btn.ghost{background:#fff;color:var(--ink);border-color:#d9d9d9}.acc-btn.sm{padding:7px 14px;font-size:13px}.acc-btn:hover{opacity:.85}.acc-btn:disabled{opacity:.35;cursor:not-allowed}
.acc-row{display:flex;align-items:center;justify-content:space-between;gap:12px;padding:12px 0;border-bottom:1px solid var(--line);flex-wrap:wrap}.acc-row:last-child{border:0}
.acc-tag{font-size:12px;border-radius:999px;padding:2px 9px;background:var(--soft);color:var(--mut)}.acc-tag.ok{background:#e6f6ee;color:var(--ok)}.acc-tag.warn{background:#fff6cc;color:#7a6200}
.acc-thumb{width:64px;height:48px;border-radius:10px;background:#0a0a0c;display:grid;place-items:center;flex:none;overflow:hidden}.acc-thumb img{width:100%;height:100%;object-fit:contain}
.acc-pc{display:flex;flex-direction:column;gap:10px}
.acc-pc .acc-pimg{height:120px;border-radius:10px;background:#0a0a0c;display:grid;place-items:center;overflow:hidden}.acc-pc .acc-pimg img{width:100%;height:100%;object-fit:contain}
.acc-price{font-weight:700}
.acc-qty{display:inline-flex;border:1px solid var(--line);border-radius:8px;overflow:hidden}
.acc-qty button{border:0;background:#fff;color:var(--ink);width:28px;height:28px;cursor:pointer;font:inherit}.acc-qty span{width:28px;text-align:center;line-height:28px}
.acc-sum{display:flex;justify-content:space-between;padding:4px 0;color:var(--mut)}.acc-sum.t{color:var(--ink);font-weight:700;font-size:17px;border-top:1px solid var(--line);margin-top:8px;padding-top:10px}
.acc-page label.f{display:block;font-size:13px;color:var(--mut);margin-bottom:10px;text-transform:none;letter-spacing:0}
.acc-page input.t{display:block;width:100%;margin-top:4px;padding:10px 12px;border:1px solid var(--line);border-radius:10px;font:inherit;background:#fff;color:var(--ink)}
.acc-page input.t:focus{outline:2px solid var(--ink);border-color:transparent}
.acc-sec{display:none}.acc-sec.on{display:block}
.acc-empty{text-align:center;color:var(--mut);padding:26px}
.acc-toast{position:fixed;left:50%;bottom:calc(28px + env(safe-area-inset-bottom,0px));transform:translateX(-50%);background:var(--ink);color:#fff;padding:10px 16px;border-radius:10px;opacity:0;pointer-events:none;transition:.25s;z-index:20}
.acc-toast.show{opacity:1}
.ord-page{max-width:1160px;margin:0 auto;padding:36px clamp(20px,5vw,64px) 96px}
.ord-back{color:var(--mut);font-size:14px;text-decoration:none}.ord-back:hover{color:var(--ink)}
.ord-title{display:flex;justify-content:space-between;align-items:flex-end;gap:20px;flex-wrap:wrap;margin:14px 0 32px}
.ord-title h1{margin:0;font-size:36px;font-weight:500;letter-spacing:-.02em;line-height:1.1;color:var(--ink)}
.ord-title p{margin:6px 0 0;color:var(--mut)}
.ord-placed{color:var(--mut);font-size:14px;text-align:right}.ord-placed b{display:block;color:var(--ink);font-weight:500;font-size:15px}
.ord-track{display:grid;grid-template-columns:repeat(4,1fr);margin-bottom:40px}
.ord-step{position:relative;padding-top:26px;color:var(--mut);font-size:14px;text-transform:capitalize}
.ord-step::before{content:"";position:absolute;top:5px;left:0;width:12px;height:12px;border-radius:50%;background:#fff;border:2px solid #d4d4d4;z-index:1}
.ord-step::after{content:"";position:absolute;top:10px;left:12px;right:0;height:2px;background:var(--line)}
.ord-step:last-child::after{display:none}
.ord-step.done{color:var(--ink);font-weight:500}.ord-step.done::before{background:var(--ok);border-color:var(--ok)}
.ord-grid{display:grid;grid-template-columns:1fr 380px;gap:48px;align-items:start}
.ord-sec{margin-bottom:40px}
.ord-sec h2{margin:0 0 14px;font-size:18px;font-weight:600;letter-spacing:-.01em;padding-bottom:14px;border-bottom:1px solid var(--line)}
.ord-item{display:flex;align-items:center;gap:18px;padding:10px 0;border-bottom:1px solid var(--line)}.ord-item:last-child{border:0}
.ord-thumb{width:84px;height:84px;border-radius:14px;background:var(--soft);display:grid;place-items:center;color:#b5b5b5;flex:none;overflow:hidden}.ord-thumb img{width:100%;height:100%;object-fit:contain}
.ord-item .nm{font-weight:500;font-size:16px;color:var(--ink)}.ord-item .q{color:var(--mut);font-size:14px}.ord-item .p{margin-left:auto;font-weight:500;color:var(--ink)}
.ord-help{border-top:1px solid var(--line);padding-top:18px}
.ord-help summary{cursor:pointer;color:var(--mut);font-size:14px;list-style:none}.ord-help summary::-webkit-details-marker{display:none}
.ord-help summary u{color:var(--ink);text-underline-offset:4px}.ord-help[open] summary{margin-bottom:22px}
.ord-note{color:var(--mut);font-size:14px;max-width:520px;margin:0 0 20px}.ord-note a,.ord-chk a{color:var(--ink);text-decoration:underline;text-underline-offset:3px}
.ord-fld{margin-bottom:18px;max-width:520px}.ord-fld label{display:block;font-size:14px;color:var(--mut);margin-bottom:6px;text-transform:none;letter-spacing:0}
.ord-fld select,.ord-fld textarea{width:100%;font:inherit;color:var(--ink);background:#fff;border:1px solid #dcdcdc;border-radius:12px;padding:12px 14px}
.ord-fld textarea{min-height:110px;resize:vertical}.ord-fld select:focus,.ord-fld textarea:focus{outline:none;border-color:var(--ink)}
.ord-chk{display:flex;gap:10px;align-items:flex-start;font-size:14px;color:var(--mut);margin-bottom:20px;max-width:520px;text-transform:none;letter-spacing:0}.ord-chk input{margin-top:4px;width:auto}
.ord-aside{position:sticky;top:24px;display:flex;flex-direction:column;gap:20px}
.ord-aside .acc-card{border-radius:18px;padding:24px 26px}
.ord-aside .acc-card h2{margin-bottom:16px;padding:0;border:0}
.ord-addr{line-height:1.7;color:var(--mut)}.ord-addr b{display:block;color:var(--ink);font-weight:500}
@media(max-width:900px){
.ord-grid{grid-template-columns:1fr;gap:36px}
.ord-aside{position:static;order:-1}
.ord-title h1{font-size:30px}.ord-placed{text-align:left}
}
@media(max-width:700px){
.acc-tabs{justify-content:flex-start;gap:24px}
.acc-stats{gap:10px;margin:0 0 36px}
.acc-stat{padding:18px 6px}
.acc-stat span{font-size:13px}
.acc-stat b{font-size:28px}
.acc-tbl th.hm,.acc-tbl td.hm{display:none}
.acc-g2,.acc-g3{grid-template-columns:1fr}
#acc-cartgrid{grid-template-columns:1fr!important}
}
footer{display:flex;flex-wrap:wrap;justify-content:center;text-align:center;gap:12px 24px;padding:32px 5vw calc(32px + env(safe-area-inset-bottom,0px));border-top:1px solid #ececec;background:#fff;color:#555;margin-top:auto}footer a{text-decoration:none}footer a:hover{color:#111}
.adm-wrap{max-width:1160px;margin:0 auto;padding:32px clamp(16px,4vw,40px) 72px}
.adm-stats{display:grid;grid-template-columns:repeat(auto-fit,minmax(135px,1fr));gap:12px;margin:0 0 24px}
.adm-stat{background:#f6f6f6;border:1px solid #ececec;border-radius:14px;padding:16px 18px;color:#111}.adm-stat small{display:block;color:#707070;font-size:11px;text-transform:uppercase;letter-spacing:.08em;margin-bottom:4px}.adm-stat b{font-size:20px;font-weight:700}
.adm-tabs{display:flex;gap:8px;overflow-x:auto;padding-bottom:10px;margin-bottom:22px;border-bottom:1px solid #ececec;scrollbar-width:none}.adm-tabs::-webkit-scrollbar{display:none}
.adm-tab{flex:none;background:#fff;color:#666;border:1px solid #e0e0e0;border-radius:999px;padding:8px 16px;font:inherit;font-size:13px;font-weight:600;cursor:pointer;transition:all .15s}.adm-tab:hover{color:#111;border-color:#111}.adm-tab.on{background:#c8102e;border-color:#c8102e;color:#fff}
.adm-bar{display:flex;gap:12px;align-items:center;justify-content:space-between;flex-wrap:wrap;margin-bottom:18px}.adm-bar input{max-width:300px;flex:1 1 180px}
.adm-panel{background:#fff;border:1px solid #ececec;border-radius:14px;padding:20px;margin-bottom:20px;color:#111}
.adm-form{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:14px;max-width:none}.adm-form .full{grid-column:1/-1}.adm-checks{display:flex;gap:20px;flex-wrap:wrap;align-items:center}
.adm-card{display:flex;gap:12px 16px;align-items:center;justify-content:space-between;flex-wrap:wrap;padding:16px 18px;background:#fff;border:1px solid #ececec;border-radius:14px;margin-bottom:10px;color:#111}
.adm-card-main{flex:1 1 220px;min-width:0}.adm-card-actions{display:flex;gap:10px;align-items:center;flex-wrap:wrap}
.adm-track{display:flex;gap:8px;flex-wrap:wrap;align-items:center;max-width:none}.adm-track input{width:130px;flex:1 1 110px}
.adm-pill{display:inline-block;padding:2px 9px;border-radius:999px;font-size:11px;font-weight:600;background:#f2f2f4;color:#333}.adm-pill.low{background:#fde8e8;color:#c8102e}
.adm-cf{display:grid;grid-template-columns:repeat(auto-fit,minmax(130px,1fr));gap:10px;max-width:none;align-items:end}
.info-article{max-width:760px;margin:0 auto;line-height:1.75;color:#222}.info-article h1{font-size:clamp(28px,5vw,44px);margin:0 0 18px;color:#111}.info-article h2{font-size:20px;margin:32px 0 10px;color:#111}.info-article p,.info-article li{color:#333}.info-article a{color:#c8102e;text-decoration:underline;text-underline-offset:3px}
@media(max-width:760px){header{padding:12px 2.5vw 12px 4vw;gap:8px 12px;justify-content:space-between;backdrop-filter:none;background:rgba(255,255,255,.98)}.logo{font-size:14px;letter-spacing:.14em}header nav{margin:0 0 0 auto;width:auto;gap:12px 14px;font-size:13px}main{padding:4vh 4vw}input,select{font-size:16px}.pd{grid-template-columns:1fr}.adm-form{grid-template-columns:1fr}.adm-track input{width:100%}}
@media(max-width:520px){footer{padding:24px 4vw calc(24px + env(safe-area-inset-bottom,0px));gap:10px;font-size:13px}.grid{grid-template-columns:repeat(2,minmax(0,1fr));gap:12px}.pg-grid{grid-template-columns:repeat(2,minmax(0,1fr));gap:10px}.pg-card{padding:10px}.btn{padding:10px 18px;font-size:14px}}
@media(max-width:360px){.grid,.pg-grid{grid-template-columns:1fr}}
.sk{background:linear-gradient(90deg,#f2f2f4 25%,#e8e8ec 50%,#f2f2f4 75%);background-size:200% 100%;animation:sk 1.4s ease-in-out infinite;border-radius:6px}
.pg .sk{background:linear-gradient(90deg,#eee 25%,#e2e2e2 50%,#eee 75%);background-size:200% 100%}
@keyframes sk{0%{background-position:200% 0}100%{background-position:-200% 0}}
.sk-line{height:14px;margin-bottom:10px}.sk-line.lg{height:34px;width:min(280px,65%);margin-bottom:20px}.sk-line.sm{width:55%}.sk-line.md{width:82%}
.sk-card{border:1px solid rgba(0,0,0,.12);border-radius:8px;padding:14px;background:#fff}
.sk-img{aspect-ratio:4/3;border-radius:8px;margin-bottom:12px}
@media(prefers-reduced-motion:reduce){.sk{animation:none}}
@media(max-width:460px){.hm-feat-grid{grid-template-columns:1fr}}
@property --wall{syntax:'<color>';inherits:true;initial-value:#efe9e1}
@property --ink{syntax:'<color>';inherits:true;initial-value:#141112}
@property --floor{syntax:'<color>';inherits:true;initial-value:#a89c92}
@keyframes tones{0%,12%,100%{--wall:#efe9e1;--ink:#141112;--floor:#a89c92}20%,32%{--wall:#0a0b0d;--ink:#cfe8d5;--floor:#181a1f}40%,52%{--wall:#f0dfdb;--ink:#550811;--floor:#b4918c}60%,72%{--wall:#090a0e;--ink:#d8e4f5;--floor:#161820}80%,92%{--wall:#0b0a09;--ink:#f0dfc4;--floor:#1a1714}}
.space{position:relative;width:100%;height:calc(100vh - 61px);min-height:540px;overflow:hidden;--wall:#efe9e1;--floor:#a89c92;--ink:#141112;background:radial-gradient(90% 60% at 50% 35%,color-mix(in srgb,var(--wall),#fff 14%),var(--wall) 75%);color:var(--ink);font-family:Jost,system-ui,sans-serif;animation:tones 20s ease-in-out infinite}
.showroom-floor{position:absolute;inset:66% 0 0;z-index:0;background:linear-gradient(color-mix(in srgb,var(--wall),var(--floor) 15%),var(--floor));pointer-events:none}
.showroom-word{position:absolute;inset:0;width:100%;height:100%;z-index:1;pointer-events:none}
.bokeh-wrap{position:relative;width:100vw;margin-left:calc(50% - 50vw);margin-top:-6vh;margin-bottom:-6vh;padding:6vh 5vw 8vh;overflow:hidden;background:radial-gradient(ellipse at 50% 45%,#ffd6d6 0%,#fff 72%);color:#111}
.ps-news+.bokeh-wrap{margin-top:0}
.ps-news{--red:#e10600;--ink:#050304;--paper:#fff;color:#fff;width:100vw;margin-left:calc(50% - 50vw);margin-top:-6vh;margin-bottom:0}
.ab{--bg:#fff;--ink:#0b0b0b;--red:#9e0b16;--mute:#666;width:100vw;margin-left:calc(50% - 50vw);margin-bottom:-6vh;background:var(--bg);color:var(--ink);font-family:"Instrument Sans",system-ui,sans-serif;overflow-x:clip}
.ab *{box-sizing:border-box}.ab h2,.ab h3,.ab h4{font-family:"Big Shoulders Display","Arial Narrow",sans-serif;line-height:.96}:where(.ab ul,.ab ol){list-style:none;margin:0;padding:0}
.ab-wrap{max-width:min(1380px,94vw);margin:0 auto;padding:clamp(4rem,8vw,7rem) clamp(1.25rem,5vw,3.5rem) 0;text-align:center}
.ab-title{font-size:clamp(3.6rem,10.5vw,10.5rem);font-weight:900;text-transform:uppercase;max-width:14ch;margin:0 auto}
.ab-title i{font-style:normal;color:var(--red)}
.ab-hero-svg{width:100%;max-width:none;height:auto;display:block;margin:0 auto}
.ab-hero-svg text{font-family:Archivo,'Arial Narrow',sans-serif;font-weight:900;font-stretch:75%;fill:#0b0b0b}
.ab-hero-svg .s{font-family:'Pinyon Script',cursive;font-weight:400;font-stretch:normal;font-size:1.3em;stroke:#0b0b0b;stroke-width:3;fill:#0b0b0b}
@keyframes carTones{0%,12%,100%{fill:#141112;stroke:#141112}20%,32%{fill:#173526;stroke:#173526}40%,52%{fill:#c8101f;stroke:#c8101f}60%,72%{fill:#101f3d;stroke:#101f3d}80%,92%{fill:#7a3e10;stroke:#7a3e10}}
.ab-hero-svg .r,.ab-hero-svg .r .s{fill:#c8101f;stroke:#c8101f;animation:carTones 20s ease-in-out infinite}
.ab-intro{display:grid;grid-template-columns:1fr;gap:2.2rem;max-width:min(1160px,92vw);margin:2.5rem auto 0;justify-items:center}
.ab-intro p{margin:0;font-size:clamp(1.2rem,1.8vw,1.65rem);line-height:1.65;max-width:64rem}
.ab-w{color:#b8b8bc;transition:color .28s ease,text-shadow .28s ease}
.ab-w.on{color:#0b0b0b;text-shadow:0 0 .75px currentColor,0 0 .75px currentColor}
.ab-feat p{margin:0 0 1rem;color:var(--mute);font-size:clamp(1rem,1.25vw,1.2rem)}
.ab-feat ul{display:flex;flex-wrap:wrap;gap:.75rem;justify-content:center}
.ab-feat li{border:1px solid #0b0b0b40;padding:.6rem 1.3rem;font-size:clamp(1rem,1.2vw,1.18rem)}
.ab-h{font-size:clamp(2.2rem,4.5vw,3.8rem);font-weight:900;text-transform:uppercase;margin:clamp(4rem,8vw,6.5rem) auto 2.5rem;text-align:center;color:var(--ink)}
.ab-scales{max-width:860px;margin:0 auto;text-align:center}
.ab-scales li{display:grid;grid-template-columns:7rem 1fr 9rem;gap:1.5rem;align-items:center;padding:1.15rem 0;border-top:1px solid #0b0b0b26}
.ab-scales li:last-child{border-bottom:1px solid #0b0b0b26}
.ab-sc{font-family:"Big Shoulders Display",sans-serif;font-size:2.6rem;font-weight:900}
.ab-bar{height:14px;background:#0b0b0b12;position:relative;overflow:hidden}
.ab-bar span{position:absolute;inset:0 auto 0 0;width:100%;background:var(--ink);transform-origin:left;transition:background .25s}
.ab-scales li:hover .ab-bar span{background:var(--red)}
.ab-bar+div b{display:block;font-weight:600}.ab-bar+div small{color:var(--mute)}
.ab-note{margin:1.25rem auto 0;color:var(--mute);font-size:.85rem;text-align:center}
.ab-crit{max-width:min(1320px,96vw);margin:0 auto;border-top:2px solid var(--ink);text-align:center}
.ab-crit li{position:relative;height:clamp(6.5rem,12vw,11rem);overflow:hidden;perspective:800px;border-bottom:1px solid #0b0b0b26;cursor:pointer;outline:none}
.ab-crit h4,.ab-crit p{position:absolute;inset:0;display:flex;align-items:center;justify-content:center;padding:0 1rem;margin:0;backface-visibility:hidden;transition:transform .42s cubic-bezier(.22,1,.36,1),opacity .3s ease}
.ab-crit h4{font-size:clamp(2rem,4vw,3.5rem);font-weight:800;text-transform:uppercase;color:#9e0b16;transform:rotateX(0deg) translateY(0);opacity:1}
.ab-crit p{font-family:'Pacifico',cursive;font-style:normal;font-size:clamp(22px,4.2vw,66px);font-weight:400;letter-spacing:0;line-height:1.18;color:var(--ink);transform:rotateX(-90deg) translateY(55%);opacity:0}
.ab-crit li:hover h4,.ab-crit li:focus-within h4,.ab-crit li.open h4{transform:rotateX(90deg) translateY(-55%);opacity:0}
.ab-crit li:hover p,.ab-crit li:focus-within p,.ab-crit li.open p{transform:rotateX(0deg) translateY(0);opacity:1}
.ab-care{background:#0b0b0b;color:#fff;margin-top:0;padding:clamp(5rem,9vw,8rem) clamp(1.25rem,6vw,4rem) clamp(1.25rem,2.5vw,2rem);text-align:center}
.ab-care>div{max-width:1160px;margin:0 auto}
.ab-care .ab-h{margin:0 auto 3rem;color:#fff;font-size:clamp(2.8rem,6vw,5.2rem)}
.ab-care ul{display:grid;grid-template-columns:repeat(3,1fr);gap:1.5rem 2.5rem;text-align:center}
.ab-care li{padding:1.5rem 0;border-top:2px solid var(--red);font-size:1.08rem;line-height:1.5;text-transform:capitalize}
.ab-about{position:relative;overflow:hidden;background:#0b0b0b;color:#f5f5f5;min-height:78vh;display:flex;align-items:center;justify-content:center;padding:clamp(4rem,8vw,6.5rem) clamp(1.25rem,4vw,3rem) clamp(5.5rem,10vw,8.5rem);text-align:center}
.ab-about-in{position:relative;max-width:min(1280px,94vw);margin:0 auto}
@keyframes aboutWm{0%,12%,100%{color:rgba(239,233,225,.24)}20%,32%{color:rgba(207,232,213,.28)}40%,52%{color:rgba(200,16,31,.36)}60%,72%{color:rgba(216,228,245,.28)}80%,92%{color:rgba(240,223,196,.28)}}
@keyframes aboutCap{0%,12%,100%{color:#efe9e1}20%,32%{color:#cfe8d5}40%,52%{color:#e10600}60%,72%{color:#d8e4f5}80%,92%{color:#f0dfc4}}
.ab-about h3{position:absolute;top:0;bottom:0;left:50%;width:100vw;transform:translateX(-50%);display:grid;place-items:center;margin:0;font-size:clamp(6rem,28vw,34rem);line-height:.85;font-weight:900;text-transform:uppercase;letter-spacing:.02em;color:rgba(239,233,225,.24);animation:aboutWm 20s ease-in-out infinite;pointer-events:none;user-select:none;white-space:nowrap;z-index:0}
.ab-about p{position:relative;z-index:1;margin:0;font-size:clamp(1.3rem,2.05vw,1.9rem);line-height:1.65;color:#e5e0d8}
.ab-d{font-family:'Pinyon Script',cursive;font-size:3em;font-weight:400;color:#efe9e1;animation:aboutCap 20s ease-in-out infinite;line-height:.75;padding-right:4px}
.ab-sw{display:inline-block;opacity:0;transform:translateY(22px);transition:opacity .35s ease,transform .42s cubic-bezier(.22,1,.36,1)}
.ab-sw.on{opacity:1;transform:translateY(0)}
@media (prefers-reduced-motion:reduce){.ab-sw{opacity:1;transform:none;transition:none}}
.sp{position:relative;overflow:hidden;container-type:size;background:#fff;width:100%;height:clamp(500px,78vh,760px);touch-action:pan-y;cursor:grab;isolation:isolate}
.sp-car{position:absolute;inset:0;width:100%;height:100%;display:block;pointer-events:none;z-index:2}
.sp-sh{position:absolute;left:50%;bottom:14%;width:min(360px,56vw);height:48px;transform:translateX(-50%);border-radius:50%;background:radial-gradient(closest-side,rgba(0,0,0,.16),transparent);pointer-events:none;z-index:1}
@media (max-width:899px){.ab-intro{grid-template-columns:1fr;gap:2rem}.ab-feat ul{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:.6rem;width:100%}.ab-feat li{display:flex;align-items:center;justify-content:center;text-align:center;padding:.7rem .6rem;font-size:.92rem}.ab-feat li:last-child{grid-column:1/-1}.ab-scales li{grid-template-columns:4.6rem 1fr;gap:.4rem 1rem}.ab-sc{font-size:2rem}.ab-scales li>div:nth-child(3){grid-column:1/-1}.ab-care ul{grid-template-columns:1fr}}
@media (prefers-reduced-motion:reduce){.ab *{transition:none!important}}
.ps-ticker{background:var(--red);overflow:hidden;white-space:nowrap;border-block:2px solid #000}
.ps-ticker-track{display:inline-flex;animation:ps-scroll 32s linear infinite}
.ps-ticker:hover .ps-ticker-track{animation-play-state:paused}
.ps-ticker-item{display:inline-flex;align-items:center;gap:.7rem;padding:.55rem 2rem;font-weight:600;font-size:.95rem}
.ab-ribbon{width:100vw;margin-left:calc(50% - 50vw);margin-top:clamp(3.5rem,7vw,5.5rem);background:#fff;color:#0b0b0b;border-block:2px solid #0b0b0b;overflow:hidden;white-space:nowrap}
.ab-ribbon-item{display:inline-block;padding:.85rem 2.2rem;font-family:"Big Shoulders Display","Arial Narrow",sans-serif;font-size:1.35rem;font-weight:800;letter-spacing:.08em;text-transform:uppercase;color:#0b0b0b}
.ps-flag{width:14px;height:14px;background:conic-gradient(#fff 25%,#000 0 50%,#fff 0 75%,#000 0) 0 0/7px 7px;display:inline-block}
@keyframes ps-scroll{to{transform:translateX(-50%)}}
.ps-slider{position:relative;overflow:hidden;background:var(--ink);outline-offset:-3px}
.ps-track{display:flex;transition:transform .7s cubic-bezier(.77,0,.18,1)}
.ps-slide{flex:0 0 100%;min-height:clamp(640px,82vh,860px);display:grid;grid-template-columns:1fr 1fr;align-items:center;gap:clamp(1.5rem,4vw,3.5rem);padding:clamp(3.5rem,6vh,5.5rem) clamp(1.5rem,8vw,7rem);background:radial-gradient(60% 90% at 80% 50%,color-mix(in srgb,var(--accent) 35%,transparent),transparent 70%),var(--ink)}
.ps-info{max-width:30rem;margin:0 auto;text-align:center}
.ps-tag{display:inline-block;background:var(--accent);color:#000;font-weight:700;font-size:.85rem;padding:.25rem .7rem;transform:skewX(-10deg)}
.ps-info h2{margin:1rem 0 .6rem;font-size:clamp(2rem,4.6vw,3.6rem);line-height:1;font-weight:800;letter-spacing:-.01em}
.ps-info p{margin:0 auto 1.5rem;color:#cfc8c8;font-size:1.05rem;line-height:1.5}
.ps-row{display:flex;align-items:center;justify-content:center;gap:1.2rem;flex-wrap:wrap}
.ps-price{font-size:1.5rem}
.ps-btn{background:#fff;color:#000;text-decoration:none;font-weight:700;padding:.8rem 1.6rem;border-radius:2px;transition:background .2s,color .2s,transform .2s}
.ps-btn:hover{background:var(--accent);transform:translateY(-2px)}
.ps-btn:focus-visible,.ps-arrow:focus-visible,.ps-dot:focus-visible{outline:2px solid #fff;outline-offset:3px}
.ps-visual{display:grid;place-items:center;min-height:clamp(340px,56vh,620px)}
.ps-visual img{max-width:100%;max-height:clamp(420px,64vh,660px);object-fit:contain;border-radius:10px;filter:drop-shadow(0 30px 30px #000)}
s.mrp,.pg-foot s,.pd s,.adm-card s,.ps-price s{color:#e10600!important;text-decoration-color:#e10600}
.ps-ghost{font-weight:900;font-size:clamp(2.5rem,7vw,5.5rem);line-height:.95;text-align:center;color:transparent;-webkit-text-stroke:2px var(--accent);opacity:.7}
.ps-arrow{position:absolute;top:50%;translate:0 -50%;width:44px;height:44px;border:1px solid #fff5;background:#000a;color:#fff;font-size:1.6rem;cursor:pointer;transition:background .2s;z-index:2}
.ps-arrow:hover{background:var(--red)}
.ps-prev{left:.75rem}.ps-next{right:.75rem}
.ps-dots{position:absolute;bottom:1rem;left:50%;translate:-50% 0;display:flex;gap:.5rem;z-index:2}
.ps-dot{width:34px;height:4px;padding:0;border:0;background:#fff4;cursor:pointer;overflow:hidden}
.ps-fill{display:block;height:100%;background:var(--red);transform-origin:left;animation:ps-fill linear forwards}
@keyframes ps-fill{from{transform:scaleX(0)}to{transform:scaleX(1)}}
@media (max-width:760px){.ps-slide{grid-template-columns:1fr;padding:2.5rem 1.25rem 4rem;min-height:clamp(580px,82vh,760px);text-align:center}.ps-visual{order:-1;min-height:280px}.ps-visual img{max-height:48vh}.ps-arrow{display:none}}
@media (prefers-reduced-motion:reduce){.ps-ticker-track{animation:none}.ps-track{transition:none}.ps-fill{animation:none;transform:scaleX(1)}}
.bokeh-wrap.full{min-height:70vh}
.bokeh-wrap .pd p,.bokeh-wrap .pd small{font-family:'Winter Sans','Inter','Instrument Sans',system-ui,sans-serif}
.bokeh-wrap .img{background:#fff;border:1px solid rgba(0,0,0,.1);padding:12px}
.bokeh-wrap .img:has(img){background:#fff}
.bokeh-wrap .muted{color:#555}
.bokeh-wrap .row{border-bottom:1px solid rgba(0,0,0,.14)}
.bokeh-wrap input,.bokeh-wrap select{background:#fff;color:#111;border:1px solid #bbb}
.bokeh-wrap .btn{background:#111;color:#fff;border-color:#111}.bokeh-wrap .btn:hover{background:#e10600;border-color:#e10600;color:#fff}
.bokeh-wrap .btn.o{background:rgba(255,255,255,.85);color:#111;border-color:#111}.bokeh-wrap .btn.o:hover{background:#111;color:#fff}
.bokeh-canvas{position:absolute;inset:0;width:100%;height:100%;display:block;z-index:0;pointer-events:none}
.bokeh-grid{position:absolute;inset:0;z-index:1;pointer-events:none;opacity:.18;background-image:linear-gradient(rgba(0,0,0,.22) 1px,transparent 1px),linear-gradient(90deg,rgba(0,0,0,.22) 1px,transparent 1px);background-size:4px 4px}
.bokeh-vig{position:absolute;inset:0;z-index:1;pointer-events:none;background:radial-gradient(ellipse at 50% 50%,transparent 55%,rgba(255,255,255,.55) 100%)}
.bokeh-inner{position:relative;z-index:2;max-width:1400px;margin:0 auto}
.pg{color:#111}.pg-title{margin:0 0 1rem;font-size:clamp(1.8rem,3vw,2.6rem);font-weight:800;color:#9e0b16}
.pg-tabs{display:flex;gap:.5rem;overflow-x:auto;padding-bottom:.5rem;margin-bottom:1.5rem;scrollbar-width:none}
.pg-tabs::-webkit-scrollbar{display:none}
.pg-tab{flex:none;background:rgba(255,255,255,.78);color:#222;border:1px solid rgba(0,0,0,.22);padding:.5rem 1rem;text-decoration:none;cursor:pointer;transition:background .2s,color .2s,border-color .2s}
.pg-tab:hover{border-color:#e10600;color:#e10600}
.pg-tab.on{background:#e10600;border-color:#e10600;color:#fff;font-weight:700}
.pg-tab:focus-visible{outline:2px solid #111;outline-offset:2px}
.pg-grid{display:grid;gap:1.5rem;grid-template-columns:repeat(auto-fill,minmax(min(100%,300px),1fr))}
@media(max-width:700px){.pg-grid{grid-template-columns:repeat(2,minmax(0,1fr));gap:10px}.pg-card{padding:10px;height:100%}.pg-card .img{padding:8px;margin-bottom:8px}.pg-card b{font-size:13px;line-height:1.3;display:-webkit-box;-webkit-line-clamp:2;-webkit-box-orient:vertical;overflow:hidden;min-height:2.6em}.pg-card small{font-size:11px;line-height:1.35;display:-webkit-box;-webkit-line-clamp:1;-webkit-box-orient:vertical;overflow:hidden}.pg-foot{gap:6px;padding-top:10px;flex-wrap:wrap}.pg-foot strong{font-size:13px;white-space:nowrap}.pg-add{padding:6px 9px;font-size:11px;white-space:nowrap}.pg-badge{top:14px;left:14px;font-size:9.5px;padding:2px 7px}}
@media(max-width:340px){.pg-grid{grid-template-columns:1fr}}
.pg-note{color:#555;margin:2rem 0}
.pg-card{position:relative;display:flex;flex-direction:column;text-decoration:none;background:rgba(255,255,255,.86);color:#111;border:1px solid rgba(0,0,0,.12);border-radius:6px;padding:14px;transition:border-color .2s,transform .2s,box-shadow .2s}
.pg-card:hover{border-color:#e10600;transform:translateY(-3px);box-shadow:0 16px 32px rgba(180,0,0,.16)}
.pg-card .img{border-radius:4px}.pg-card .img img{transition:transform .35s ease}.pg-card:hover .img img{transform:scale(1.05)}
.pg-badge{position:absolute;top:22px;left:22px;z-index:2;background:#e10600;color:#fff;font-size:11px;font-weight:700;letter-spacing:.08em;text-transform:uppercase;padding:3px 9px;transform:skewX(-10deg)}
.pg-foot{display:flex;align-items:center;justify-content:space-between;gap:10px;margin-top:auto;padding-top:12px}
.pg-add{background:#111;color:#fff;border:0;border-radius:3px;padding:7px 14px;font:inherit;font-size:12px;font-weight:700;cursor:pointer;transition:background .2s,color .2s}
.pg-add:hover:not(:disabled){background:#e10600;color:#fff}.pg-add:disabled{opacity:.35;cursor:not-allowed}
.space .btn{background:#111;color:#fff;border-color:#111}.space .btn:hover{background:#fff;color:#111}.space .btn.o{background:#fff;color:#111;border-color:#111}.space .btn.o:hover{background:#111;color:#fff}
#bg-collage{position:absolute;inset:0;width:100%;height:100%;z-index:1;pointer-events:none;display:block}
.stage{position:absolute;inset:0;z-index:2;display:flex;align-items:center;justify-content:center;animation:sc .85s .55s cubic-bezier(.2,.8,.2,1) both}
.float{position:relative;width:100%;height:100%}
.float canvas{width:100%;height:100%;border:0;outline:none;background:transparent;position:relative;z-index:2;display:block}
.hero-ui{position:absolute;inset:0;z-index:4;display:flex;flex-direction:column;justify-content:space-between;padding:clamp(28px,4.5vh,52px) 4.2vw;pointer-events:none}
.hero-copy{margin:auto 0;padding-left:.7vw;max-width:600px;pointer-events:auto}
.hero-eyebrow{display:flex;align-items:center;gap:24px;font-size:clamp(12px,1vw,17px);font-weight:500;letter-spacing:.32em;text-transform:uppercase;color:#0d0d0d}
.hero-eyebrow i{width:clamp(80px,11.5vw,194px);height:1px;background:rgba(13,13,13,.75)}
.hero-copy h1{margin:clamp(6px,1.3vh,16px) 0 0;font:italic 200 clamp(56px,6.9vw,120px)/1 "Exo 2",sans-serif;letter-spacing:-.025em;color:#0d0d0d}
.hero-copy h1 b{font-weight:900;letter-spacing:-.03em}
.hero-tag{margin:clamp(6px,1.4vh,16px) 0 0;font-size:clamp(22px,2.45vw,42px);font-weight:300;color:#3b3734;letter-spacing:-.01em}
.hero-btn{display:inline-flex;align-items:center;gap:12px;align-self:flex-end;margin-top:0;pointer-events:auto;padding:4px 6px;border:0;background:none;color:var(--ink);font-family:'Pinyon Script',cursive;font-size:clamp(30px,3.2vw,46px);font-weight:400;line-height:1;letter-spacing:.02em;text-decoration:none;transition:color .2s,transform .2s,opacity .2s}
.hero-btn:hover{color:#c8102e;transform:translateY(-2px)}
.hero-btn svg{width:22px;height:22px;fill:none;stroke:currentColor;stroke-width:1.6;stroke-linecap:round;stroke-linejoin:round;transition:transform .2s}
.hero-btn:hover svg{transform:translateX(4px)}
@keyframes ob-in{from{opacity:0}to{opacity:1}}
@keyframes ob-bounce{0%,100%{transform:translateY(0)}30%{transform:translateY(-28px)}55%{transform:translateY(9px)}75%{transform:translateY(-4px)}}
@keyframes ob-spin{from{transform:rotate(0deg)}to{transform:rotate(360deg)}}
.ob-badge{position:absolute;right:clamp(16px,4vw,48px);bottom:clamp(16px,4vh,36px);width:clamp(100px,12vw,155px);height:auto;z-index:3;pointer-events:none;margin:0}
@media(max-width:700px){.ob-badge{width:88px;right:14px;bottom:14px}}
.ob-l{opacity:0;transform-box:fill-box;transform-origin:center;animation:ob-in .6s ease-out forwards,ob-bounce 1.6s cubic-bezier(.34,1.56,.64,1) infinite}
.ob-ring{transform-origin:340px 340px;animation:ob-spin 22s linear infinite}
@media(max-width:900px){
.space{height:min(88vh,680px);min-height:540px}
.stage{justify-content:center;align-items:center;padding-right:0}
.float{width:100%;height:100%}
.hero-ui{padding:24px 22px}
.hero-copy{margin:0;padding-left:0}
.hero-copy h1{font-size:clamp(44px,12vw,64px)}
.hero-tag{font-size:clamp(17px,4.6vw,24px)}
.hero-btn{margin-top:auto;align-self:flex-end;height:46px;padding:0 22px}
}
.title{position:absolute;left:5vw;bottom:48px;z-index:5;font-weight:800;font-size:clamp(40px,6vw,84px);line-height:.95;letter-spacing:-.03em;pointer-events:none}
.title span{display:inline-block;animation:li 1s cubic-bezier(.2,.9,.3,1.2) both;animation-delay:calc(1.5s + var(--i)*70ms)}
.title .red{color:#E10600}
.hero-cta{position:absolute;right:5vw;bottom:52px;z-index:5;display:flex;gap:12px;flex-wrap:wrap}
@keyframes li{from{opacity:0;transform:translateY(60%);filter:blur(12px)}}
.c{position:fixed;top:0;bottom:0;left:0;width:50%;z-index:99;pointer-events:none;background:#9e0b16;animation:cl 1.3s .5s cubic-bezier(.7,0,.2,1) forwards}
.c.right{left:auto;right:0;background:#111;animation-name:cr}
.loader{position:fixed;inset:0;z-index:100;display:flex;flex-direction:column;align-items:center;justify-content:center;pointer-events:none;text-align:center;transition:opacity .45s ease}
.space:not(.wait) .loader{opacity:0}
.loader-brand{font-weight:800;font-size:clamp(34px,6vw,72px);letter-spacing:.18em;color:#fff;text-transform:uppercase;text-shadow:0 6px 28px rgba(0,0,0,.35)}
.roll-wrap{height:28px;overflow:hidden;margin-top:10px}
.roll{display:flex;flex-direction:column;animation:roll 6s cubic-bezier(.65,0,.35,1) infinite}
.roll span{height:28px;line-height:28px;font-size:13px;letter-spacing:.26em;text-transform:uppercase;color:rgba(255,255,255,.88)}
@keyframes roll{0%,18%{transform:translateY(0)}25%,43%{transform:translateY(-28px)}50%,68%{transform:translateY(-56px)}75%,93%{transform:translateY(-84px)}100%{transform:translateY(-112px)}}
@keyframes cl{to{transform:translateX(-101%)}}
@keyframes cr{to{transform:translateX(101%)}}
@keyframes sc{from{transform:translateX(36px) scale(.76);opacity:0}to{transform:translateX(0) scale(1);opacity:1}}
@media (prefers-reduced-motion:reduce){.space *{animation:none!important}.c,.loader{display:none}}
.wait .c,.wait .stage,.wait .title span{animation-play-state:paused!important}
.wait .float{opacity:0}
.ft-links{display:flex;flex-wrap:wrap;justify-content:center;gap:12px 24px;width:100%}
.dev-by{display:inline-flex;align-items:center;justify-content:center;gap:6px;width:100%;margin-top:4px;font-size:13px;color:#707070}
.v17-svg{width:52px;height:auto;display:block;flex:none}
.cursive-container{font-family:'Pacifico',cursive;font-size:clamp(75px,21vw,155px);fill:none;stroke-width:4;stroke-linecap:round;stroke-linejoin:round;text-anchor:middle;letter-spacing:.04em}
.cursive-char{opacity:0;stroke:#111;stroke-dasharray:var(--dash) var(--dash);stroke-dashoffset:var(--dash);animation:drawCursive 1.5s ease-out var(--delay) infinite}
@keyframes drawCursive{0%{stroke-dashoffset:var(--dash);opacity:0}10%{opacity:1}65%,88%{stroke-dashoffset:0;opacity:1}100%{stroke-dashoffset:0;opacity:0}}
.ambient-glow{animation:ambientPulse 4s ease-in-out infinite alternate}
@keyframes ambientPulse{0%{opacity:.3}100%{opacity:.5}}
.text-group{animation:gentleFloat 5s ease-in-out infinite;animation-delay:3s}
@keyframes gentleFloat{0%,100%{transform:translateY(0)}50%{transform:translateY(-8px)}}
@media(max-width:520px){footer{flex-direction:column;align-items:center}.ft-links{flex-wrap:wrap;gap:8px 16px;overflow:visible}}`;
const PAGE = `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Pit Stop — die-cast model cars</title><meta name="description" content="Die-cast miniature model cars in India."><link rel="canonical" href="https://www.thepitstop.in/"><link rel="icon" type="image/png" href="/img/favicon.png"><link rel="shortcut icon" href="/img/favicon.png"><link rel="apple-touch-icon" href="/img/favicon.png"><link rel="preconnect" href="https://fonts.googleapis.com"><link rel="preconnect" href="https://fonts.gstatic.com" crossorigin><link rel="preconnect" href="https://cdnjs.cloudflare.com"><link rel="stylesheet" href="https://fonts.googleapis.com/css2?family=Archivo:ital,wdth,wght@0,75..100,400..900;1,75..100,900&family=Barlow+Condensed:wght@800&family=Big+Shoulders+Display:wght@700;900&family=Exo+2:ital,wght@1,200;1,800;1,900&family=Instrument+Sans:wght@400;500;600&family=Inter:wght@400;500;600&family=Jost:wght@300;400;500&family=Pacifico&family=Pinyon+Script&family=Poppins:wght@400;700;800&family=Space+Mono&display=swap"><script src="https://accounts.google.com/gsi/client" async defer></script><script>window.__G_CID=__G_CID__;</script><style>${CSS}</style></head><body>
<header><a class="logo" href="#/">PIT STOP</a><nav><a href="#/shop" class="nav-ico" aria-label="Shop" title="Shop"><img src="/img/icon-shop.png" alt="Shop"></a><span id="who"></span></nav></header>
<section class="space wait" id="space" style="display:none"><div class="c" aria-hidden="true"></div><div class="c right" aria-hidden="true"></div><div class="loader" aria-hidden="true"><div class="loader-brand">Pit Stop</div><div class="roll-wrap"><div class="roll"><span>Warming up the engine</span><span>Tuning the chassis</span><span>Polishing die-cast</span><span>Entering the garage</span><span>Warming up the engine</span></div></div></div><div class="showroom-floor" aria-hidden="true"></div><svg class="showroom-word" viewBox="0 0 1000 1000" preserveAspectRatio="none" aria-label="PITSTOP" role="img"><defs><text id="sr-word" x="20" y="660" textLength="960" lengthAdjust="spacingAndGlyphs" style="font:italic 900 860px Archivo,'Arial Narrow',sans-serif;font-stretch:75%;fill:var(--ink)">PITSTOP</text><linearGradient id="sr-fade" x1="0" y1="660" x2="0" y2="1000" gradientUnits="userSpaceOnUse"><stop offset="0" stop-color="#fff" stop-opacity=".75"/><stop offset=".85" stop-color="#fff" stop-opacity=".1"/></linearGradient><mask id="sr-m" maskUnits="userSpaceOnUse" x="0" y="660" width="1000" height="340"><rect y="660" width="1000" height="340" fill="url(#sr-fade)"/></mask></defs><use href="#sr-word"/><g mask="url(#sr-m)"><use href="#sr-word" transform="matrix(1 0 0 -1 0 1320)"/></g></svg><div class="stage"><div class="float"><canvas id="car" aria-label="BMW G82 M4 with Adro Kit 2022"></canvas></div></div><div class="hero-ui" style="justify-content:flex-end"><a class="hero-btn" href="#/shop">Explore collection <svg viewBox="0 0 24 24"><path d="M4 12h15M13 6l6 6-6 6"/></svg></a></div></section>
<main id="app"></main><footer><div class="ft-links">${[['contact', 'Contact'], ['faq', 'FAQ'], ['shipping', 'Shipping & Returns'], ['privacy', 'Privacy'], ['terms', 'Terms']].map(([p, lbl]) => `<a href="#/info/${p}">${lbl}</a>`).join('')}</div><div class="dev-by"><span>Developed by</span><a href="https://www.instagram.com/vachan_17_?jplx=MTk3eXdldHkzYnp1NA==" target="_blank" rel="noopener noreferrer" aria-label="V17 on Instagram" title="V17 on Instagram" style="display:inline-flex;align-items:center"><svg class="v17-svg" xmlns="http://www.w3.org/2000/svg" viewBox="240 45 470 210" role="img" aria-label="Neon Cursive animation for V17"><g class="text-group"><text class="cursive-container" x="475" y="195"><tspan class="cursive-char" style="--color:#c8102e; --dash:498; --delay:0.00s;">V</tspan><tspan class="cursive-char" style="--color:#f97316; --dash:481; --delay:0.12s;">1</tspan><tspan class="cursive-char" style="--color:#eab308; --dash:405; --delay:0.24s;">7</tspan></text></g></svg></a></div></footer>
<script src="https://cdnjs.cloudflare.com/ajax/libs/three.js/r128/three.min.js"></script>
<script src="https://cdn.jsdelivr.net/npm/three@0.128.0/examples/js/loaders/GLTFLoader.js"></script>
<script src="https://cdnjs.cloudflare.com/ajax/libs/gsap/3.12.5/gsap.min.js"></script>
<script src="https://cdnjs.cloudflare.com/ajax/libs/gsap/3.12.5/ScrollTrigger.min.js"></script>
<script>(${client.toString()})()</script></body></html>`;
function client() {
  const app = document.getElementById('app'), inr = n => '₹' + Number(n || 0).toLocaleString('en-IN'), esc = t => String(t == null ? '' : t).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const CATS = ['Supercars', 'Classic Cars', 'JDM Legends', 'Muscle Cars', 'Formula Racing', 'Vintage Models', 'Limited Editions', 'Gulf Edition', 'Off-Road Machines'], STEPS = ['confirmed', 'packed', 'shipped', 'delivered'];
  let user = null, cart = JSON.parse(localStorage.cart || '[]'), code = localStorage.code || '', cp = null, carGltfP = null;
  const loadCarGltf = () => carGltfP || (carGltfP = new Promise((ok, no) => new THREE.GLTFLoader().load('/img/bmw_g82_m4_with_adro_kit_2022__www.vecarz.com/scene.gltf', ok, undefined, err => { carGltfP = null; no(err); })));
  const isLowEnd = () => (navigator.hardwareConcurrency && navigator.hardwareConcurrency <= 2) || (navigator.deviceMemory && navigator.deviceMemory <= 2);
  const isMob = () => window.innerWidth < 900 || (window.matchMedia && window.matchMedia('(pointer:coarse)').matches);
  const api = async (p, m = 'GET', b) => { const r = await fetch('/api' + p, { method: m, headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + (localStorage.tok || '') }, body: b && JSON.stringify(b) }); const d = await r.json().catch(() => ({})); if (!r.ok) throw new Error(d.error || 'Something went wrong'); return d; };
  const save = () => { localStorage.cart = JSON.stringify(cart); const cc = document.getElementById('cc'); if (cc) { const n = cart.reduce((a, c) => a + c.qty, 0); cc.textContent = n; cc.style.display = n ? 'grid' : 'none'; } };
  const stock = p => p.stock < 1 ? 'Pre-order (30%)' : p.stock < 5 ? 'Only ' + p.stock + ' left' : 'In stock';
  const card = p => { A.cache[p._id] = p; const badge = p.stock < 1 ? 'Pre-order' : p.limited ? 'Rare' : p.stock < 5 ? 'Low stock' : ''; return `<a class="pg-card" href="#/p/${p._id}">${badge ? `<span class="pg-badge">${badge}</span>` : ''}<div class="img">${p.image ? `<img loading="lazy" decoding="async" src="${esc(p.image)}" alt="${esc(p.name)}">` : '<span style="color:' + esc(p.color || '#999') + '">●</span>'}</div><b>${esc(p.name)}</b><small class="muted">${esc(p.brand)} · ${esc(p.scale)} · ${stock(p)}</small><div class="pg-foot"><strong>${p.originalPrice > p.price ? `<s class="muted" style="font-weight:400;font-size:.82em;margin-right:6px">${inr(p.originalPrice)}</s>` : ''}${inr(p.price)}</strong><button class="pg-add" onclick="event.preventDefault();event.stopPropagation();A.add('${p._id}',1);this.textContent='${p.stock < 1 ? 'Booked' : 'Added'}'">${p.stock < 1 ? 'Pre-order 30%' : 'Add to cart'}</button></div></a>`; };
  const steps = s => '<div class="steps">' + STEPS.map((x, i) => `<i class="${STEPS.indexOf(s) >= i ? 'on' : ''}">${x}</i>`).join('') + (s === 'cancelled' ? '<i class="on">cancelled</i>' : '') + '</div>';
  const totals = () => { const sub = cart.reduce((a, c) => a + c.price * c.qty, 0), d = cp ? Math.round(sub * cp.percent / 100) : 0, net = sub - d, hasPreorder = cart.some(c => c.preorder || c.stock < 1), dueRaw = cart.reduce((a, c) => a + ((c.preorder || c.stock < 1) ? Math.round(c.price * 0.3) : c.price) * c.qty, 0), due = hasPreorder ? Math.round(dueRaw * (sub ? net / sub : 1)) : net, bal = Math.max(0, net - due), sh = cart.length && due < 2999 ? 99 : 0; return { sub, d, due, bal, hasPreorder, sh, t: due + sh }; };
  const form = (id, fields, btn, onsub) => { app.insertAdjacentHTML('beforeend', `<form id="${id}">${fields}<p class="err" id="err"></p><button class="btn">${btn}</button></form>`); document.getElementById(id).onsubmit = async e => { e.preventDefault(); const d = Object.fromEntries(new FormData(e.target)); try { await onsub(d); } catch (x) { document.getElementById('err').textContent = x.message; } }; };
  const inp = (n, l, t = 'text', v = '', x = '') => `<label>${l}<input name="${n}" type="${t}" value="${esc(v)}" ${x}></label>`;
  function bokeh(wrapId, canvasId, ribbon) {
    const wrap = document.getElementById(wrapId), canvas = document.getElementById(canvasId);
    if (!window.THREE || !wrap || !canvas) return;
    const THREE = window.THREE;
    const renderer = new THREE.WebGLRenderer({ canvas, antialias: false, powerPreference: 'high-performance' });
    renderer.setPixelRatio(1);
    renderer.setClearColor(0xffffff, 1);
    const scene = new THREE.Scene(), camera = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1);
    const U = { uTime: { value: 0 }, uAspect: { value: 1 }, uMouse: { value: new THREE.Vector2(0, 0) }, uScale: { value: 400 }, uPR: { value: 1 } };
    const fragBlob = 'varying vec2 vUv; uniform float uTime; uniform float uAspect; uniform vec2 uMouse;\nfloat blob(vec2 uv, vec2 c, vec2 r, float rot, float soft){ uv -= c; uv.x *= uAspect; float s = sin(rot), co = cos(rot); uv = mat2(co, -s, s, co) * uv; return smoothstep(1.0, 1.0 - soft, length(uv / r)); }\nvoid main(){ vec2 uv = vUv + uMouse * 0.012; float t = uTime; float g = 0.0;\ng += 0.25 * blob(uv, vec2(0.5, 0.45), vec2(0.55, 0.5), 0.0, 1.0);\ng += 0.22 * blob(uv, vec2(0.12, 0.88), vec2(0.2, 0.14), 0.0, 1.0);\ng += 0.55 * blob(uv + vec2(0.0, sin(t*.5)*.004), vec2(0.78, 0.30), vec2(0.16, 0.065), 0.42, 0.9);\ng += 0.35 * blob(uv, vec2(0.66, 0.31), vec2(0.04, 0.025), 0.4, 0.85);\ng += 0.45 * blob(uv, vec2(0.28, 0.355), vec2(0.05, 0.03), 0.4, 0.8);\ng += 0.40 * blob(uv, vec2(0.5, 0.055), vec2(0.48, 0.03), 0.0, 0.9);\ng += 0.35 * blob(uv, vec2(0.55, 0.095), vec2(0.17, 0.02), -0.12, 0.9);\ng *= 0.92 + 0.08 * sin(t * 0.6 + uv.x * 4.0);\nvec3 col = mix(vec3(1.0), vec3(0.90, 0.04, 0.06), clamp(g, 0.0, 0.78));\nfloat n = fract(sin(dot(gl_FragCoord.xy, vec2(12.9898, 78.233))) * 43758.5453); col += (n - 0.5) * 0.015;\ngl_FragColor = vec4(col, 1.0); }';
    const fragRibbon = 'varying vec2 vUv; uniform float uTime; uniform float uAspect; uniform vec2 uMouse;\nfloat hash(vec2 p){ return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }\nfloat noise(vec2 p){ vec2 i = floor(p), f = fract(p); f = f * f * (3.0 - 2.0 * f); return mix(mix(hash(i), hash(i + vec2(1.0, 0.0)), f.x), mix(hash(i + vec2(0.0, 1.0)), hash(i + vec2(1.0, 1.0)), f.x), f.y); }\nfloat fbm(vec2 p){ float v = 0.0, a = 0.5; for (int i = 0; i < 3; i++) { v += a * noise(p); p = p * 2.02 + vec2(1.7, 9.2); a *= 0.5; } return v; }\nvoid main(){ vec2 uv = vUv + uMouse * 0.012; float t = uTime; vec2 p = vec2(uv.x * uAspect, uv.y) * 1.7; float tt = t * 0.07; vec2 q = vec2(fbm(p + vec2(0.0, tt)), fbm(p + vec2(5.2, 1.3) - tt)); vec2 r = vec2(fbm(p + 3.0 * q + vec2(1.7, 9.2) + tt * 1.5), fbm(p + 3.0 * q + vec2(8.3, 2.8) - tt)); float f = fbm(p + 3.0 * r); float h = uv.y * 1.5 + f * 1.4 + r.x * 0.8; float band = 0.5 + 0.5 * sin(h * 5.5 - t * 0.12); float body = smoothstep(0.1, 0.8, (1.0 - uv.y) * 0.9 + f * 0.55 - 0.12 + uv.x * 0.1); float inten = pow(band, 2.0) * body * 1.15 + body * body * 0.25; vec3 col = mix(vec3(1.0), vec3(0.90, 0.03, 0.06), clamp(inten * 0.72, 0.0, 0.85)); col = mix(col, vec3(1.0, 0.35, 0.22), clamp(pow(band, 9.0) * body * 0.35, 0.0, 0.4)); col *= 0.97 + 0.03 * sin(t * 0.6 + uv.x * 4.0); float n = fract(sin(dot(gl_FragCoord.xy, vec2(12.9898, 78.233))) * 43758.5453); col += (n - 0.5) * 0.015; gl_FragColor = vec4(col, 1.0); }';
    const bgMat = new THREE.ShaderMaterial({
      uniforms: U, depthTest: false,
      vertexShader: 'varying vec2 vUv; void main(){ vUv = uv; gl_Position = vec4(position.xy, 0., 1.); }',
      fragmentShader: ribbon ? fragRibbon : fragBlob
    });
    const bg = new THREE.Mesh(new THREE.PlaneGeometry(2, 2), bgMat); bg.frustumCulled = false; scene.add(bg);
    const N = window.innerWidth < 768 ? 36 : 64, pos = new Float32Array(N * 3), size = new Float32Array(N), col = new Float32Array(N * 3), soft = new Float32Array(N), phase = new Float32Array(N), speed = new Float32Array(N), alpha = new Float32Array(N);
    const pal = [[0.95, 0.06, 0.05], [0.75, 0.03, 0.03], [1.0, 0.25, 0.1], [0.55, 0.02, 0.03], [1.0, 0.45, 0.2]];
    for (let i = 0; i < N; i++) {
      const big = i < 8;
      pos[i * 3] = Math.random() - 0.5; pos[i * 3 + 1] = (Math.random() * 0.9 - 0.55) * (Math.random() < 0.7 ? 0.9 : 1.0); pos[i * 3 + 2] = Math.random();
      size[i] = big ? 50 + Math.random() * 60 : 5 + Math.pow(Math.random(), 2.2) * 38;
      const c = pal[Math.floor(Math.random() * pal.length)]; col[i * 3] = c[0]; col[i * 3 + 1] = c[1]; col[i * 3 + 2] = c[2];
      soft[i] = big ? 1.0 : Math.random() * 0.8; alpha[i] = big ? 0.16 + Math.random() * 0.14 : 0.25 + Math.random() * 0.6;
      phase[i] = Math.random() * 6.283; speed[i] = 0.15 + Math.random() * 0.5;
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(pos, 3)); g.setAttribute('aSize', new THREE.BufferAttribute(size, 1));
    g.setAttribute('aColor', new THREE.BufferAttribute(col, 3)); g.setAttribute('aSoft', new THREE.BufferAttribute(soft, 1));
    g.setAttribute('aAlpha', new THREE.BufferAttribute(alpha, 1)); g.setAttribute('aPhase', new THREE.BufferAttribute(phase, 1)); g.setAttribute('aSpeed', new THREE.BufferAttribute(speed, 1));
    const ptsMat = new THREE.ShaderMaterial({
      uniforms: U, transparent: true, depthTest: false, depthWrite: false, blending: THREE.AdditiveBlending,
      vertexShader: 'attribute float aSize; attribute vec3 aColor; attribute float aSoft; attribute float aAlpha; attribute float aPhase; attribute float aSpeed;\nuniform float uTime; uniform vec2 uMouse; uniform float uScale; uniform float uPR;\nvarying vec3 vColor; varying float vSoft; varying float vAlpha;\nvoid main(){ vec2 p = position.xy; p.x += sin(uTime * aSpeed + aPhase) * 0.012 + uMouse.x * 0.03 * position.z; p.y += cos(uTime * aSpeed * 0.8 + aPhase) * 0.015 + uMouse.y * 0.03 * position.z; gl_Position = vec4(p * 2.0, 0.0, 1.0); gl_PointSize = aSize * (uScale / 272.0) * uPR; vColor = aColor; vSoft = aSoft; vAlpha = aAlpha * (0.75 + 0.25 * sin(uTime * (0.6 + aSpeed) + aPhase * 3.0)); }',
      fragmentShader: 'varying vec3 vColor; varying float vSoft; varying float vAlpha;\nvoid main(){ float d = length(gl_PointCoord - 0.5) * 2.0; if (d > 1.0) discard; float soft = smoothstep(1.0, 0.0, d); float disc = smoothstep(1.0, 0.82, d) * (0.55 + 0.45 * d); float a = mix(disc, soft, vSoft); gl_FragColor = vec4(vColor * a * vAlpha, a * vAlpha); }'
    });
    const points = new THREE.Points(g, ptsMat); points.frustumCulled = false;
    const ptsScene = new THREE.Scene(); ptsScene.add(points);
    const rtOpts = { minFilter: THREE.LinearFilter, magFilter: THREE.LinearFilter, format: THREE.RGBAFormat, depthBuffer: false };
    const rtA = new THREE.WebGLRenderTarget(4, 4, rtOpts), rtB = new THREE.WebGLRenderTarget(4, 4, rtOpts);
    const quadVert = 'varying vec2 vUv; void main(){ vUv = uv; gl_Position = vec4(position.xy, 0., 1.); }';
    const blurMat = new THREE.ShaderMaterial({
      uniforms: { tDiffuse: { value: null }, uDir: { value: new THREE.Vector2() } }, depthTest: false, depthWrite: false, blending: THREE.NoBlending, vertexShader: quadVert,
      fragmentShader: 'uniform sampler2D tDiffuse; uniform vec2 uDir; varying vec2 vUv; void main(){ vec4 s = vec4(0.0); for (int i = 0; i < 9; i++) { float f = float(i) / 8.0 * 2.0 - 1.0; s += texture2D(tDiffuse, vUv + uDir * f); } gl_FragColor = s / 9.0; }'
    });
    const compMat = new THREE.ShaderMaterial({
      uniforms: { tDiffuse: { value: null } }, depthTest: false, depthWrite: false, transparent: true, blending: THREE.NormalBlending,
      vertexShader: quadVert,
      fragmentShader: 'uniform sampler2D tDiffuse; varying vec2 vUv; void main(){ vec3 c = texture2D(tDiffuse, vUv).rgb; float a = clamp(max(c.r, max(c.g, c.b)) * 0.65, 0.0, 0.72); gl_FragColor = vec4(c, a); }'
    });
    const quadScene = new THREE.Scene(), quad = new THREE.Mesh(new THREE.PlaneGeometry(2, 2), blurMat); quad.frustumCulled = false; quadScene.add(quad);
    let cw = 400, ch = 400, vis = true;
    const onResize = () => {
      if (!document.getElementById(canvasId)) return;
      const w = wrap.clientWidth, h = wrap.clientHeight;
      if (!w || !h) return;
      renderer.setSize(w, h, false);
      rtA.setSize(Math.max(2, Math.floor(w * 0.5)), Math.max(2, Math.floor(h * 0.5)));
      rtB.setSize(Math.max(2, Math.floor(w * 0.5)), Math.max(2, Math.floor(h * 0.5)));
      cw = w; ch = h; U.uAspect.value = w / h; U.uScale.value = Math.min(w, h * 272 / 482);
    };
    const target = new THREE.Vector2(0, 0);
    const onMove = e => { if (!vis) return; const r = wrap.getBoundingClientRect(); target.set(((e.clientX - r.left) / r.width - 0.5) * 2, -((e.clientY - r.top) / r.height - 0.5) * 2); };
    const io = window.IntersectionObserver ? new IntersectionObserver(es => { vis = es[0].isIntersecting; }, { rootMargin: '100px' }) : null;
    if (io) io.observe(wrap);
    window.addEventListener('resize', onResize);
    window.addEventListener('pointermove', onMove, { passive: true });
    onResize();
    const clock = new THREE.Clock();
    (function loop() {
      if (!document.getElementById(canvasId)) {
        if (io) io.disconnect();
        window.removeEventListener('resize', onResize); window.removeEventListener('pointermove', onMove);
        rtA.dispose(); rtB.dispose(); renderer.dispose(); return;
      }
      if (vis && !document.hidden) {
        U.uTime.value = clock.getElapsedTime();
        U.uMouse.value.lerp(target, 0.05);
        renderer.autoClear = true;
        renderer.setRenderTarget(rtA); renderer.setClearColor(0x000000, 0); renderer.clear(); renderer.render(ptsScene, camera);
        quad.material = blurMat;
        const bp = 5 * (U.uScale.value / 272), rx = bp / cw, ry = bp / ch;
        blurMat.uniforms.tDiffuse.value = rtA.texture; blurMat.uniforms.uDir.value.set(rx, 0); renderer.setRenderTarget(rtB); renderer.render(quadScene, camera);
        blurMat.uniforms.tDiffuse.value = rtB.texture; blurMat.uniforms.uDir.value.set(0, ry); renderer.setRenderTarget(rtA); renderer.render(quadScene, camera);
        renderer.setRenderTarget(null); renderer.setClearColor(0xffffff, 1); renderer.render(scene, camera);
        renderer.autoClear = false; quad.material = compMat; compMat.uniforms.tDiffuse.value = rtA.texture; renderer.render(quadScene, camera);
      }
      requestAnimationFrame(loop);
    })();
  }
  const A = window.A = {
    add: (id, qty) => { const p = A.cache[id]; const pre = p.stock < 1; const cap = pre ? 5 : Math.min(10, p.stock); const i = cart.find(c => c.id === id); if (i) { i.qty = Math.min(cap, i.qty + qty); i.preorder = pre; if (!i.image && p.image) i.image = p.image; } else cart.push({ id, name: p.name, price: p.price, stock: p.stock, preorder: pre, image: p.image || '', qty: Math.min(qty, cap) }); save(); },
    qty: (id, v) => { cart.find(c => c.id === id).qty = Math.max(1, Math.min(10, +v || 1)); save(); route(); },
    del: id => { cart = cart.filter(c => c.id !== id); save(); route(); },
    wish: async id => { if (!user) return (location.hash = '#/login'); user.wishlist = await api('/wish/' + id, 'POST'); route(); },
    coupon: async () => { try { cp = await api('/coupon', 'POST', { code: document.getElementById('cpn').value, subtotal: totals().sub }); code = cp.code; localStorage.code = code; } catch (e) { cp = null; code = ''; alert(e.message); } route(); },
    logout: () => { delete localStorage.tok; user = null; location.hash = '#/'; boot(); },
    tab: 'products', showForm: false, q: '',
    setTab: t => { A.tab = t; route(); },
    toggleForm: v => { A.showForm = v; if (!v) A.edit = null; route(); },
    status: async (id, s) => { await api('/admin/orders/' + id, 'PATCH', { status: s }); },
    track: async (id, f) => { await api('/admin/orders/' + id, 'PATCH', { courier: f.courier.value, trackingId: f.trackingId.value }); alert('Tracking saved'); },
    shiprocket: async id => { try { const o = await api('/admin/orders/' + id + '/shiprocket', 'POST'); alert(o.srAwb ? 'Shiprocket AWB: ' + o.srAwb : 'Pushed to Shiprocket (Order #' + o.srOrderId + ')'); route(); } catch (x) { alert(x.message); } },
    retStatus: async (id, s) => { await api('/admin/returns/' + id, 'PATCH', { status: s }); },
    delp: async id => { if (confirm('Delete product?')) { await api('/products/' + id, 'DELETE'); route(); } },
    editp: async id => { A.edit = id ? await api('/products/' + id) : null; A.tab = 'products'; A.showForm = true; route(); },
    delc: async id => { await api('/admin/coupons/' + id, 'DELETE'); route(); },
    share: async b => { const t = (document.querySelector('.pd h1') || {}).textContent || 'Pit Stop'; try { if (navigator.share) await navigator.share({ title: t, text: 'Check out ' + t + ' on Pit Stop', url: location.href }); else { await navigator.clipboard.writeText(location.href); b.textContent = 'Link copied!'; setTimeout(() => { b.textContent = 'Share'; }, 1800); } } catch {} },
    cache: {}
  };
  const views = {
    home: async () => {
      const NEWS = [
        'Gulf Edition 1:64 Collection is IN STOCK — Starting at ₹649!',
        'BMW M4 GT3, Ford GT, Porsche 911 GT2 RS & GT-R R35 now ₹699 (MRP ₹1,500)',
        'Volkswagen Amarok #15 — Special price ₹599 (MRP ₹1,000)',
        'JDM Legends: Toyota Sprinter Trueno (AE86) editions in stock at ₹649',
        'Free shipping on orders above ₹2,999 · Self Pickup available',
        'Use code PITSTOP10 for 10% off your order'
      ];
      const SLIDES = [
        { tag: 'New Arrival · ₹649 (MRP ₹999)', title: 'Toyota Sprinter Trueno AE86 H2', text: 'Lightweight, balanced, timeless. AE86 H2 Concept 1:64 die-cast with display base.', price: '₹649', cta: 'Browse JDM', link: '#/shop/JDM%20Legends', image: '/news/' + encodeURIComponent('WhatsApp Image 2026-12-26 at 12.14.10.jpeg'), color: '#e10600' },
        { tag: 'Gulf Edition · ₹699 (MRP ₹999)', title: 'Nissan GT-R R35 50th Anniversary', text: '50th Anniversary Gulf Edition 1:64 collector model in iconic light blue & orange.', price: '₹699', cta: 'Shop Gulf Edition', link: '#/shop/Gulf%20Edition', image: '/news/' + encodeURIComponent('WhatsApp Image 2026-12-26 at 12.15.38.jpeg'), color: '#4fc3f7' },
        { tag: 'Gulf Edition · ₹699 (MRP ₹999)', title: 'Porsche 911 GT2 RS', text: 'The ultimate expression of performance, now in Gulf livery. Built for true enthusiasts.', price: '₹699', cta: 'Shop Gulf Edition', link: '#/shop/Gulf%20Edition', image: '/news/' + encodeURIComponent('WhatsApp Image 2026-12-28 at 14.32.15.jpeg'), color: '#4fc3f7' },
        { tag: 'JDM Legends · ₹649 (MRP ₹999)', title: 'Toyota Sprinter Trueno AE86', text: 'Yellow & Black Trueno Sprinter 1:64 edition with collector display stand.', price: '₹649', cta: 'Shop JDM Legends', link: '#/shop/JDM%20Legends', image: '/news/' + encodeURIComponent('WhatsApp Image 2026-12-28 at 14.32.16.jpeg'), color: '#f9a825' },
        { tag: 'Track Spec · ₹699 (MRP ₹999)', title: 'BMW M4 GT3 EVO #1', text: 'BMW M Motorsport #1 1:64 die-cast racer. Orders above ₹2,999 ship free across India.', price: '₹699', cta: 'Shop Supercars', link: '#/shop/Supercars', image: '/news/' + encodeURIComponent('WhatsApp Image 2026-12-28 at 14.32.5.jpeg'), color: '#1f4bff' }
      ];
      app.innerHTML = `<section class="ps-news" aria-label="Featured offers"><div class="ps-slider" id="ps-slider" tabindex="0" aria-roledescription="carousel"><div class="ps-track" id="ps-track">${SLIDES.map((s, k) => `<article class="ps-slide" aria-hidden="${k !== 0}" style="--accent:${s.color}"><div class="ps-info"><span class="ps-tag">${esc(s.tag)}</span><h2>${esc(s.title)}</h2><p>${esc(s.text)}</p><div class="ps-row">${s.price ? `<strong class="ps-price"><s class="mrp" style="font-size:.72em;margin-right:8px;font-weight:500">₹999</s>${esc(s.price)}</strong>` : ''}<a class="ps-btn" href="${s.link}" tabindex="${k === 0 ? 0 : -1}">${esc(s.cta)}</a></div></div><div class="ps-visual">${s.image ? `<img src="${s.image}" alt="${esc(s.title)}" loading="${k === 0 ? 'eager' : 'lazy'}" decoding="async"${k === 0 ? ' fetchpriority="high"' : ''}>` : `<span class="ps-ghost">${esc(s.title)}</span>`}</div></article>`).join('')}</div><button class="ps-arrow ps-prev" id="ps-prev" aria-label="Previous slide">‹</button><button class="ps-arrow ps-next" id="ps-next" aria-label="Next slide">›</button><div class="ps-dots" id="ps-dots" role="tablist">${SLIDES.map((_, k) => `<button role="tab" aria-selected="${k === 0}" aria-label="Go to slide ${k + 1}" class="ps-dot${k === 0 ? ' on' : ''}" data-i="${k}"></button>`).join('')}</div></div></section><section class="ab" aria-labelledby="ab-t"><div class="ab-wrap"><h2 id="ab-t" class="rv" style="margin:0"><svg class="ab-hero-svg" viewBox="-60 -80 1120 1220" role="img" aria-label="More than just miniature cars."><text x="0" y="340" font-size="340" textLength="660" lengthAdjust="spacingAndGlyphs"><tspan class="s">M</tspan>ORE</text><text x="700" y="217" font-size="135" textLength="300" lengthAdjust="spacingAndGlyphs">THAN</text><text x="700" y="340" font-size="135" textLength="300" lengthAdjust="spacingAndGlyphs">JUST</text><text x="0" y="660" font-size="310" textLength="1000" lengthAdjust="spacingAndGlyphs">MINIATURE</text><text x="230" y="1020" font-size="380" textLength="770" lengthAdjust="spacingAndGlyphs" class="r"><tspan class="s">C</tspan>ARS.</text></svg></h2><div class="ab-intro rv"><p>Diecast cars are miniature replicas of real-life automobiles, primarily manufactured using metal alloys such as zinc alloy. They recreate the design, proportions and details of actual vehicles, making them popular among automobile enthusiasts and collectors.</p><div class="ab-feat"><p>Depending on the model, they may feature:</p><ul><li>Opening doors</li><li>Detailed interiors</li><li>Working steering</li><li>Realistic wheels</li><li>Miniature engine details</li></ul></div></div><div class="ab-ribbon" aria-hidden="true"><div class="ps-ticker-track">${['Small scale. Serious passion.', 'Built for collectors', 'Precision in every detail', 'Legendary machines in miniature', 'Crafted for the display shelf', 'Driven by heritage'].concat(['Small scale. Serious passion.', 'Built for collectors', 'Precision in every detail', 'Legendary machines in miniature', 'Crafted for the display shelf', 'Driven by heritage']).map(s => `<span class="ab-ribbon-item">${s}</span>`).join('')}</div></div><h3 class="ab-h rv">Pick your scale</h3><ul class="ab-scales"><li class="rv"><span class="ab-sc">1:12</span><div class="ab-bar" role="img" aria-label="Approx. length 35–40 cm"><span data-w="1.000" style="transform:scaleX(1.000)"></span></div><div><b>35–40 cm*</b><small>Large display models</small></div></li><li class="rv"><span class="ab-sc">1:18</span><div class="ab-bar" role="img" aria-label="Approx. length 23–28 cm"><span data-w="0.700" style="transform:scaleX(0.700)"></span></div><div><b>23–28 cm*</b><small>Highly detailed display models</small></div></li><li class="rv"><span class="ab-sc">1:24</span><div class="ab-bar" role="img" aria-label="Approx. length 17–20 cm"><span data-w="0.500" style="transform:scaleX(0.500)"></span></div><div><b>17–20 cm*</b><small>Popular display size</small></div></li><li class="rv"><span class="ab-sc">1:32</span><div class="ab-bar" role="img" aria-label="Approx. length 13–15 cm"><span data-w="0.375" style="transform:scaleX(0.375)"></span></div><div><b>13–15 cm*</b><small>Compact display models</small></div></li><li class="rv"><span class="ab-sc">1:43</span><div class="ab-bar" role="img" aria-label="Approx. length 9–11 cm"><span data-w="0.275" style="transform:scaleX(0.275)"></span></div><div><b>9–11 cm*</b><small>Detailed compact models</small></div></li><li class="rv"><span class="ab-sc">1:64</span><div class="ab-bar" role="img" aria-label="Approx. length 6–8 cm"><span data-w="0.200" style="transform:scaleX(0.200)"></span></div><div><b>6–8 cm*</b><small>Small display model cars</small></div></li></ul><p class="ab-note">* Approximate length. Bars show relative size.</p><h3 class="ab-h rv">What makes a model special</h3><ul class="ab-crit"><li class="rv" tabindex="0" onclick="this.classList.toggle('open')"><h4>Rarity</h4><p>Limited production quantities or discontinued models.</p></li><li class="rv" tabindex="0" onclick="this.classList.toggle('open')"><h4>Authenticity</h4><p>Officially licensed replicas.</p></li><li class="rv" tabindex="0" onclick="this.classList.toggle('open')"><h4>Craftsmanship</h4><p>Quality of paint, interior and exterior detailing.</p></li><li class="rv" tabindex="0" onclick="this.classList.toggle('open')"><h4>Scale accuracy</h4><p>How faithfully the miniature represents the original vehicle.</p></li><li class="rv" tabindex="0" onclick="this.classList.toggle('open')"><h4>Condition</h4><p>Packaging, paintwork and overall preservation.</p></li></ul></div><div class="ab-care"><div><h3 class="ab-h rv">Looking after your collection</h3><ul><li class="rv">Keep models away from direct sunlight.</li><li class="rv">Use a soft microfiber cloth for dusting.</li><li class="rv">Avoid touching delicate exterior details unnecessarily.</li><li class="rv">Store original packaging safely.</li><li class="rv">Keep models in a dry environment.</li><li class="rv">Use enclosed display cabinets to reduce dust accumulation.</li></ul></div></div><div class="ab-about"><div class="ab-about-in"><h3>About Us</h3><p>Driven by a passion for automotive excellence, we bring together an exclusive world of miniature masterpieces inspired by the most iconic machines ever created. From timeless classics and legendary supercars to precision-crafted racing models, each piece represents a celebration of design, engineering, and craftsmanship. We believe collecting is more than an interest; it is an appreciation for the details, stories, and heritage behind every automobile. Our vision is to create a destination where enthusiasts and collectors can discover exceptional models, find rare favourites, and build collections that reflect their passion. Because true automotive excellence is never defined by size, but by the impression it leaves.</p></div></div><div class="sp" id="hang-stage" aria-label="Interactive hanging 3D model car"><div class="sp-sh"></div><canvas class="sp-car" id="hang-car"></canvas></div></section>`;
      const introP = document.querySelector('.ab-intro > p');
      if (introP && !window.matchMedia('(prefers-reduced-motion: reduce)').matches) {
        introP.innerHTML = introP.textContent.trim().split(/\s+/).map(w => `<span class="ab-w">${esc(w)}</span>`).join(' ');
        const words = [...introP.querySelectorAll('.ab-w')];
        let prevN = -1, rafW = 0;
        const syncWords = () => {
          rafW = 0;
          if (!document.body.contains(introP)) { window.removeEventListener('scroll', onWordScroll); return; }
          const r = introP.getBoundingClientRect(), vh = window.innerHeight || 800;
          const p = Math.max(0, Math.min(1, (vh * 0.84 - r.top) / (vh * 0.42 + r.height)));
          const n = Math.round(p * words.length);
          if (n !== prevN) { prevN = n; words.forEach((w, i) => w.classList.toggle('on', i < n)); }
        };
        const onWordScroll = () => { if (!rafW) rafW = requestAnimationFrame(syncWords); };
        window.addEventListener('scroll', onWordScroll, { passive: true });
        syncWords();
      }
      const critItems = [...document.querySelectorAll('.ab-crit li')];
      if (critItems.length && (window.matchMedia('(hover: none)').matches || window.innerWidth <= 900)) {
        let rafC = 0;
        const syncCrit = () => {
          rafC = 0;
          if (!document.body.contains(critItems[0])) { window.removeEventListener('scroll', onCritScroll); return; }
          const vh = window.innerHeight || 800;
          critItems.forEach(li => {
            const r = li.getBoundingClientRect(), c = r.top + r.height * 0.5;
            li.classList.toggle('open', c >= vh * 0.34 && c <= vh * 0.68);
          });
        };
        const onCritScroll = () => { if (!rafC) rafC = requestAnimationFrame(syncCrit); };
        window.addEventListener('scroll', onCritScroll, { passive: true });
        syncCrit();
      }
      const aboutP = document.querySelector('.ab-about p');
      if (aboutP && !window.matchMedia('(prefers-reduced-motion: reduce)').matches) {
        const ws = aboutP.textContent.trim().split(/\s+/);
        aboutP.innerHTML = ws.map((w, i) => i === 0 ? `<span class="ab-sw"><span class="ab-d">${esc(w[0])}</span>${esc(w.slice(1))}</span>` : `<span class="ab-sw">${esc(w)}</span>`).join(' ');
        const aWords = [...aboutP.querySelectorAll('.ab-sw')];
        let prevA = -1, rafA = 0;
        const syncAbout = () => {
          rafA = 0;
          if (!document.body.contains(aboutP)) { window.removeEventListener('scroll', onAboutScroll); return; }
          const r = aboutP.getBoundingClientRect(), vh = window.innerHeight || 800;
          const p = Math.max(0, Math.min(1, (vh * 0.88 - r.top) / (vh * 0.45 + r.height)));
          const n = Math.round(p * aWords.length);
          if (n !== prevA) { prevA = n; aWords.forEach((w, i) => w.classList.toggle('on', i < n)); }
        };
        const onAboutScroll = () => { if (!rafA) rafA = requestAnimationFrame(syncAbout); };
        window.addEventListener('scroll', onAboutScroll, { passive: true });
        syncAbout();
      }
      const scaleBars = [...document.querySelectorAll('.ab-bar span')];
      if (scaleBars.length && !window.matchMedia('(prefers-reduced-motion: reduce)').matches) {
        let rafB = 0;
        const syncBars = () => {
          rafB = 0;
          if (!document.body.contains(scaleBars[0])) { window.removeEventListener('scroll', onBarScroll); return; }
          const vh = window.innerHeight || 800;
          scaleBars.forEach(b => {
            const target = parseFloat(b.dataset.w || '1');
            const r = b.parentElement.getBoundingClientRect();
            const p = Math.max(0, Math.min(1, (vh * 0.9 - r.top) / (vh * 0.42)));
            b.style.transform = `scaleX(${(target * p).toFixed(4)})`;
          });
        };
        const onBarScroll = () => { if (!rafB) rafB = requestAnimationFrame(syncBars); };
        window.addEventListener('scroll', onBarScroll, { passive: true });
        syncBars();
      }
      if (window.gsap && window.ScrollTrigger) {
        window.ScrollTrigger.getAll().forEach(t => t.kill());
        window.gsap.registerPlugin(window.ScrollTrigger);
        if (!window.matchMedia('(prefers-reduced-motion: reduce)').matches) {
          window.gsap.set('.rv', { opacity: 0 });
          window.ScrollTrigger.batch('.rv', { start: 'top 92%', once: true, onEnter: e => window.gsap.fromTo(e, { y: 24, opacity: 0 }, { y: 0, opacity: 1, duration: 0.75, stagger: 0.08, ease: 'power2.out' }) });
        }
      }
      const sl = document.getElementById('ps-slider'), tr = document.getElementById('ps-track'), dots = [...document.querySelectorAll('#ps-dots .ps-dot')], slidesEls = [...document.querySelectorAll('#ps-track .ps-slide')];
      if (sl && tr) {
        let idx = 0, paused = false, tm = null, tx = null;
        const n = slidesEls.length, ms = 5000;
        const renderDots = () => dots.forEach((d, k) => {
          d.classList.toggle('on', k === idx);
          d.setAttribute('aria-selected', String(k === idx));
          d.innerHTML = k === idx ? `<span class="ps-fill" style="animation-duration:${ms}ms;animation-play-state:${paused ? 'paused' : 'running'}"></span>` : '';
        });
        const sched = () => { clearTimeout(tm); if (!paused && document.getElementById('ps-slider')) tm = setTimeout(() => go(idx + 1), ms); };
        const go = k => {
          idx = ((k % n) + n) % n;
          tr.style.transform = `translateX(-${idx * 100}%)`;
          slidesEls.forEach((el, j) => { el.setAttribute('aria-hidden', String(j !== idx)); const a = el.querySelector('.ps-btn'); if (a) a.tabIndex = j === idx ? 0 : -1; });
          renderDots(); sched();
        };
        const setPause = p => { paused = p; const f = sl.querySelector('.ps-fill'); if (f) f.style.animationPlayState = p ? 'paused' : 'running'; sched(); };
        document.getElementById('ps-prev').onclick = () => go(idx - 1);
        document.getElementById('ps-next').onclick = () => go(idx + 1);
        dots.forEach(d => { d.onclick = () => go(+d.dataset.i); });
        sl.onkeydown = e => { if (e.key === 'ArrowRight') go(idx + 1); if (e.key === 'ArrowLeft') go(idx - 1); };
        sl.onmouseenter = () => setPause(true); sl.onmouseleave = () => setPause(false);
        sl.onfocusin = () => setPause(true); sl.onfocusout = () => setPause(false);
        sl.ontouchstart = e => { tx = e.touches[0].clientX; };
        sl.ontouchend = e => { if (tx == null) return; const dx = e.changedTouches[0].clientX - tx; if (Math.abs(dx) > 50) go(dx < 0 ? idx + 1 : idx - 1); tx = null; };
        renderDots(); sched();
      }
      const st = document.getElementById('hang-stage'), hc = document.getElementById('hang-car');
      if (st && hc) {
        const B = 0, cl = (v, a, b) => Math.max(a, Math.min(b, v));
        let tx = 0, ty = 0, cx = 0, cy = 0, gyro = false, az = 0, vz = 0, ax = 0, vx = 0, vis = true, hPivot = null, hRend = null, hScene = null, hCam = null, hInit = false, lastH = 0, needH = true, hRing = null, hRingMat = null;
        const hRopes = [];
        const io = window.IntersectionObserver ? new IntersectionObserver(es => { vis = es[0].isIntersecting; }, { rootMargin: '120px' }) : null;
        if (io) io.observe(st);
        st.addEventListener('pointermove', e => {
          if (gyro || e.pointerType === 'touch') return;
          const r = st.getBoundingClientRect();
          const nx = ((e.clientX - r.left) / r.width - 0.5) * 2, ny = ((e.clientY - r.top) / r.height - 0.5) * 2;
          ty = cl(nx, -1, 1) * 24; tx = cl(ny, -1, 1) * 12;
        }, { passive: true });
        st.addEventListener('pointerleave', () => { if (!gyro) { tx = 0; ty = 0; } });
        const onOrient = () => window.addEventListener('deviceorientation', e => {
          if (e.gamma == null) return;
          gyro = true; ty = cl(e.gamma, -40, 40) * 0.65; tx = cl((e.beta || 50) - 50, -30, 30) * 0.4;
        }, { passive: true });
        if (window.DeviceOrientationEvent && typeof DeviceOrientationEvent.requestPermission === 'function') {
          window.addEventListener('touchstart', () => {
            DeviceOrientationEvent.requestPermission().then(p => { if (p === 'granted') onOrient(); }).catch(() => {});
          }, { once: true, passive: true });
        } else if ('DeviceOrientationEvent' in window) onOrient();
        if (window.THREE && THREE.GLTFLoader) {
          const low = isLowEnd(), mobH = isMob();
          let hResume = () => {};
          const initHang3d = () => {
            if (hInit) return; hInit = true;
            try {
              hRend = new THREE.WebGLRenderer({ canvas: hc, antialias: mobH ? !low : true, alpha: true, powerPreference: 'high-performance' });
              hRend.setPixelRatio(Math.min(window.devicePixelRatio || 1, mobH ? (low ? 1 : 1.35) : 2));
            hRend.setClearColor(0x000000, 0);
            hRend.outputEncoding = THREE.sRGBEncoding;
            hRend.toneMapping = THREE.ACESFilmicToneMapping;
            hRend.toneMappingExposure = 0.95;
            hScene = new THREE.Scene(); hCam = new THREE.PerspectiveCamera(36, 1.5, 0.1, 100);
            const envW = mobH ? 256 : 512, envH = mobH ? 128 : 256, es = envW / 512;
            const envC = document.createElement('canvas'); envC.width = envW; envC.height = envH;
            const eg = envC.getContext('2d'), egr = eg.createLinearGradient(0, 0, 0, envH);
            egr.addColorStop(0.0, '#101216'); egr.addColorStop(0.18, '#ffffff'); egr.addColorStop(0.28, '#22242c');
            egr.addColorStop(0.46, '#d8dde6'); egr.addColorStop(0.50, '#09090b'); egr.addColorStop(1.0, '#050507');
            eg.fillStyle = egr; eg.fillRect(0, 0, envW, envH);
            eg.save();
            eg.filter = `blur(${Math.round(7 * es)}px)`;
            eg.fillStyle = 'rgba(255,255,255,0.88)';
            eg.font = `italic 900 ${Math.round(74 * es)}px Archivo, sans-serif`;
            eg.textAlign = 'center'; eg.textBaseline = 'middle';
            eg.fillText('PITSTOP', 135 * es, 92 * es); eg.fillText('PITSTOP', 385 * es, 92 * es);
            eg.restore();
            eg.fillStyle = '#ffffff'; eg.fillRect(40 * es, 24 * es, 140 * es, 22 * es); eg.fillRect(280 * es, 18 * es, 170 * es, 26 * es);
            const envTex = new THREE.CanvasTexture(envC);
            envTex.mapping = THREE.EquirectangularReflectionMapping; envTex.encoding = THREE.sRGBEncoding;
            const pmrem = new THREE.PMREMGenerator(hRend), envRT = pmrem.fromEquirectangular(envTex);
            hScene.environment = envRT.texture; envTex.dispose(); pmrem.dispose();
            hCam.position.set(0, 0.25, 4.1); hCam.lookAt(0, -0.05, 0);
            hScene.add(new THREE.HemisphereLight(0xffffff, 0x08080a, 0.35));
            const l1 = new THREE.DirectionalLight(0xffffff, 0.75); l1.position.set(5, 8, 6); hScene.add(l1);
            const l2 = new THREE.DirectionalLight(0xdde8ff, 0.65); l2.position.set(-6, 4, -5); hScene.add(l2);
            const l3 = new THREE.DirectionalLight(0xffffff, 0.85); l3.position.set(0, 3, -8); hScene.add(l3);
            hRing = new THREE.Mesh(new THREE.CylinderGeometry(1.62, 1.62, 0.26, mobH ? 64 : 128, 1, true));
            hRing._l2 = l2; hRing._l3 = l3;
            hRing.visible = false;
            const ringTilt = new THREE.Group(); ringTilt.position.set(0, -0.02, 0); ringTilt.rotation.set(0.20, 0, 0.16);
            ringTilt.add(hRing); hScene.add(ringTilt);
            const buildRingLabel = () => {
              const cw = window.innerWidth < 900 ? 2048 : 4096, step = cw / 8;
              const c = document.createElement('canvas'); c.width = cw; c.height = Math.round(cw * 0.26 / (2 * Math.PI * 1.62));
              const x = c.getContext('2d');
              x.fillStyle = '#ffffff'; x.textAlign = 'center'; x.textBaseline = 'middle';
              x.font = `800 ${Math.round(c.height * 0.85)}px 'Barlow Condensed', sans-serif`;
              for (let i = 0; i < 8; i++) { x.fillText('PITSTOP', step * i + step / 2, c.height / 2); x.fillText('•', step * i, c.height / 2); }
              const t = new THREE.CanvasTexture(c); t.anisotropy = mobH ? Math.min(4, hRend.capabilities.getMaxAnisotropy()) : 8;
              hRingMat = new THREE.MeshBasicMaterial({ map: t, color: 0x141112, side: THREE.DoubleSide, transparent: true, alphaTest: 0.05 });
              hRing.material = hRingMat; hRing.visible = true; needH = true;
            };
            (document.fonts && document.fonts.load ? document.fonts.load("800 100px 'Barlow Condensed'").catch(() => {}) : Promise.resolve()).then(buildRingLabel);
            const fitHang = () => {
              const w = hc.clientWidth, h = hc.clientHeight;
              if (!w || !h || !hRend) return;
              hCam.fov = w < 640 ? 48 : 36;
              hRend.setSize(w, h, false); hCam.aspect = w / h; hCam.updateProjectionMatrix();
            };
            window.addEventListener('resize', fitHang); fitHang();
            const hookPos = new THREE.Vector3(0, 3.6, 0), upVec = new THREE.Vector3(0, 1, 0), tmpW = new THREE.Vector3(), tmpDir = new THREE.Vector3(), tmpMid = new THREE.Vector3();
            const ropeMat = new THREE.MeshStandardMaterial({ color: 0x181818, roughness: 0.85, metalness: 0.1 });
            const eyeMat = new THREE.MeshStandardMaterial({ color: 0x333333, roughness: 0.4, metalness: 0.7 });
            const updateRopes = () => {
              for (const { anchor, rope } of hRopes) {
                anchor.getWorldPosition(tmpW);
                tmpDir.subVectors(hookPos, tmpW);
                const len = tmpDir.length();
                tmpMid.addVectors(tmpW, hookPos).multiplyScalar(0.5);
                rope.position.copy(tmpMid);
                rope.scale.set(1, len, 1);
                rope.quaternion.setFromUnitVectors(upVec, tmpDir.normalize());
              }
            };
            loadCarGltf().then(gltf => {
              if (!document.getElementById('hang-stage')) return;
              const m = gltf.scene.clone();
              m.traverse(o => {
                if (o.isMesh && o.material) {
                  o.material = o.material.clone();
                  o.material.envMap = hScene.environment;
                  o.material.envMapIntensity = 1.85;
                  if (/PaintTNR/i.test(o.material.name || '')) {
                    o.material.color.setHex(0x060608); o.material.metalness = 0.72; o.material.roughness = 0.12;
                    if ('clearcoat' in o.material) { o.material.clearcoat = 1.0; o.material.clearcoatRoughness = 0.08; }
                  }
                  o.material.needsUpdate = true;
                }
              });
              const b = new THREE.Box3().setFromObject(m), sz = new THREE.Vector3(), ct = new THREE.Vector3();
              b.getSize(sz); b.getCenter(ct);
              const s = 2.65 / Math.max(sz.x, sz.y, sz.z || 1);
              m.scale.setScalar(s); m.position.set(-ct.x * s, -ct.y * s, -ct.z * s);
              const carTilt = new THREE.Group(); carTilt.add(m);
              hPivot = new THREE.Group(); hPivot.add(carTilt);
              hScene.add(hPivot);
              hPivot.updateMatrixWorld(true);
              // Raycast straight down onto the unrotated car mesh so all 4 eyelets + ropes stick directly to the body
              const mw = sz.x * s, ml = sz.z * s, mh = sz.y * s;
              const rc = new THREE.Raycaster(), down = new THREE.Vector3(0, -1, 0);
              const blackInner = new THREE.MeshBasicMaterial({ color: 0x000000 });
              const pts = [[-mw * 0.30, ml * 0.28], [mw * 0.30, ml * 0.28], [-mw * 0.30, -ml * 0.28], [mw * 0.30, -ml * 0.28]];
              for (const [px, pz] of pts) {
                rc.set(new THREE.Vector3(px, 5, pz), down);
                const hits = rc.intersectObject(m, true);
                const localHit = hits.length ? hits[0].point.clone() : new THREE.Vector3(px, mh * 0.15, pz);
                const anchor = new THREE.Object3D(); anchor.position.copy(localHit);
                const eye = new THREE.Mesh(new THREE.TorusGeometry(0.028, 0.009, 8, 16), eyeMat);
                eye.position.copy(localHit); eye.rotation.y = Math.PI / 2;
                const inner = new THREE.Mesh(new THREE.SphereGeometry(0.022, 10, 10), blackInner);
                inner.position.copy(localHit);
                carTilt.add(anchor); carTilt.add(eye); carTilt.add(inner);
                const rope = new THREE.Mesh(new THREE.CylinderGeometry(0.011, 0.011, 1, 8), ropeMat);
                hScene.add(rope);
                hRopes.push({ anchor, rope });
              }
              carTilt.rotation.x = 15 * Math.PI / 180; // Nose down (+Z pitches down)
              hPivot.position.set(0, -0.04, 0);
              hPivot.rotation.y = Math.PI * 0.28; // Front-right 3/4 view
              fitHang(); hPivot.updateMatrixWorld(true); updateRopes(); needH = true; hRend.render(hScene, hCam);
            }).catch(() => {});
          } catch {}
          };
          const hLazy = window.IntersectionObserver ? new IntersectionObserver(es => {
            if (es[0].isIntersecting) { hLazy.disconnect(); initHang3d(); }
          }, { rootMargin: '350px' }) : null;
          if (hLazy) hLazy.observe(st); else initHang3d();
        }
        const syncToneEl = document.querySelector('.ab-hero-svg .r'), mobHang = isMob();
        let lastToneH = 0, hRaf = 0;
        const disposeHang = () => {
          if (io) io.disconnect();
          if (hScene) {
            hScene.traverse(o => {
              if (o.geometry) o.geometry.dispose();
              if (o.material) { const ms = Array.isArray(o.material) ? o.material : [o.material]; ms.forEach(m => { if (m.map) m.map.dispose(); m.dispose(); }); }
            });
            if (hScene.environment && hScene.environment.dispose) hScene.environment.dispose();
          }
          if (hRend) hRend.dispose();
        };
        function f(now) {
          hRaf = 0;
          if (!document.getElementById('hang-stage')) { disposeHang(); return; }
          if (vis && !document.hidden) {
            if (hRing && hRingMat) {
              hRing.rotation.y = (now / 1000) * 0.35;
              if (syncToneEl && now - lastToneH >= 120) { lastToneH = now; const fc = getComputedStyle(syncToneEl).fill; if (fc) { hRingMat.color.setStyle(fc); if (hRing._l2) hRing._l2.color.setStyle(fc); if (hRing._l3) hRing._l3.color.setStyle(fc); } }
              needH = true;
            }
            const moving = Math.abs(tx - cx) > 0.015 || Math.abs(ty - cy) > 0.015 || Math.abs(az) > 0.015 || Math.abs(ax) > 0.015 || Math.abs(vz) > 0.005 || Math.abs(vx) > 0.005;
            if ((moving || needH) && (!isLowEnd() || now - lastH >= 32)) {
              lastH = now; needH = false;
              const px = cx, py = cy; cx += (tx - cx) * 0.09; cy += (ty - cy) * 0.09;
              vz += -0.05 * az - 0.06 * vz - (cy - py) * 0.05; az = cl(az + vz, -5, 5);
              vx += -0.05 * ax - 0.06 * vx + (cx - px) * 0.05; ax = cl(ax + vx, -3.5, 3.5);
              if (hPivot && hRend) {
                hPivot.rotation.y = Math.PI * 0.28 + (cy / 24) * 0.34;
                hPivot.rotation.x = (cx / 12) * 0.12 + (ax / 3.5) * 0.05;
                hPivot.rotation.z = -(az / 5) * 0.07;
                hPivot.updateMatrixWorld(true);
                if (hRopes.length && hScene) {
                  for (const { anchor, rope } of hRopes) {
                    const p0 = anchor.getWorldPosition(rope._w || (rope._w = new THREE.Vector3()));
                    const d0 = (rope._d || (rope._d = new THREE.Vector3())).set(0, 3.6, 0).sub(p0);
                    const len = d0.length();
                    rope.position.copy(p0).addScaledVector(d0, 0.5);
                    rope.scale.set(1, len, 1);
                    rope.quaternion.setFromUnitVectors(rope._u || (rope._u = new THREE.Vector3(0, 1, 0)), d0.normalize());
                  }
                }
                hRend.render(hScene, hCam);
              }
            }
          } else if (mobHang) return;
          hRaf = requestAnimationFrame(f);
        }
        const wakeHang = () => { if (mobHang && !hRaf && vis && !document.hidden && document.getElementById('hang-stage')) hRaf = requestAnimationFrame(f); };
        if (mobHang) {
          if (io) io.disconnect();
          const ioM = window.IntersectionObserver ? new IntersectionObserver(es => { vis = es[0].isIntersecting; wakeHang(); }, { rootMargin: '120px' }) : null;
          if (ioM) ioM.observe(st);
          document.addEventListener('visibilitychange', wakeHang);
        }
        hRaf = requestAnimationFrame(f);
      }
    },
    shop: async (cat, q, rare) => {
      const l = await api('/products?' + new URLSearchParams({ ...(cat ? { category: cat } : {}), ...(q ? { q } : {}), ...(rare ? { limited: 1 } : {}) }));
      app.innerHTML = `<section class="bokeh-wrap full" id="bokeh-shop"><canvas class="bokeh-canvas" id="bokeh-sc"></canvas><div class="bokeh-grid"></div><div class="bokeh-vig"></div><div class="bokeh-inner pg"><h2 class="pg-title">${esc(rare ? 'Rare finds' : cat || (q ? '“' + q + '”' : 'Shop'))}</h2><form id="sf" style="display:flex;gap:10px;max-width:420px;margin-bottom:20px"><input name="q" placeholder="Search cars" value="${esc(q || '')}"><button class="btn">Go</button></form><div class="pg-tabs" role="tablist" aria-label="Collections"><a href="#/shop" role="tab" aria-selected="${!cat}" class="pg-tab${!cat ? ' on' : ''}">All</a>${CATS.map(c => `<a role="tab" aria-selected="${c === cat}" class="pg-tab${c === cat ? ' on' : ''}" href="#/shop/${encodeURIComponent(c)}">${c}</a>`).join('')}</div><div class="pg-grid">${l.map(card).join('')}</div>${!l.length ? '<p class="pg-note">No cars in this collection yet.</p>' : ''}</div></section>`;
      bokeh('bokeh-shop', 'bokeh-sc');
      document.getElementById('sf').onsubmit = e => { e.preventDefault(); location.hash = '#/shop?q=' + encodeURIComponent(e.target.q.value); };
    },
    p: async id => {
      const [p, revs, myOrders] = await Promise.all([api('/products/' + id), api('/products/' + id + '/reviews'), user ? api('/orders/mine').catch(() => []) : Promise.resolve([])]);
      A.cache[id] = p;
      const w = user && user.wishlist.map(String).includes(id);
      const bought = !!user && myOrders.some(o => (o.items || []).some(i => String(i.product) === String(id)));
      const avg = revs.length ? (revs.reduce((a, r) => a + r.rating, 0) / revs.length).toFixed(1) : null;
      const specs = [p.sku && 'SKU ' + p.sku, p.material, p.ageRating && 'Age ' + p.ageRating].filter(Boolean).join(' · ');
      const myRev = user && revs.find(r => String(r.user) === String(user.id));
      const myStars = myRev ? myRev.rating : 0;
      app.innerHTML = `<section class="bokeh-wrap full" id="bokeh-prod"><canvas class="bokeh-canvas" id="bokeh-pc"></canvas><div class="bokeh-grid"></div><div class="bokeh-vig"></div><div class="bokeh-inner"><p style="margin:0 0 20px"><a href="#/shop" onclick="if(history.length>1){history.back();return false}" aria-label="Back" title="Back" style="display:inline-block;color:#111;text-decoration:none;font-size:32px;line-height:1;padding:2px 0">&#8592;</a></p><div class="pd"><div class="img" style="aspect-ratio:1">${p.image ? `<img src="${esc(p.image)}" alt="${esc(p.name)}">` : '<span style="color:' + esc(p.color || '#999') + '">●</span>'}</div><div><p class="muted">${esc(p.category)}${p.limited ? ' · <span class="tag">Limited edition</span>' : ''}</p><h1 style="font-size:44px">${esc(p.name)}</h1><p>${esc(p.brand)} · Scale ${esc(p.scale)}${avg ? ` · ★ ${avg} (${revs.length})` : ''}</p>${specs ? `<p class="muted">${esc(specs)}</p>` : ''}<h2 style="margin:0 0 6px">${p.originalPrice > p.price ? `<s class="muted" style="font-weight:400;font-size:.7em;margin-right:8px">${inr(p.originalPrice)}</s>` : ''}${inr(p.price)}</h2><p class="muted">${stock(p)}</p><p>${esc(p.description)}</p><div class="row" style="border:0;padding:0"><input class="q" id="qt" type="number" min="1" max="${p.stock < 1 ? 5 : 10}" value="1"><button class="btn" onclick="A.add('${id}',+qt.value);location.hash='#/cart'">${p.stock < 1 ? 'Pre-order (30% · ' + inr(Math.round(p.price * 0.3)) + ')' : 'Add to cart'}</button><button class="btn o" onclick="A.wish('${id}')">${w ? '♥ Saved' : '♡ Wishlist'}</button><button class="btn o" type="button" onclick="A.share(this)">Share</button></div>${p.stock < 1 ? `<p class="muted" style="color:#9e0b16;font-weight:600">Out of stock — Pre-order by paying 30% (${inr(Math.round(p.price * 0.3))}) now to book your piece. Remaining 70% (${inr(p.price - Math.round(p.price * 0.3))}) payable on dispatch.</p>` : ''}<p class="muted">Free shipping over ₹2,999, otherwise live Shiprocket rate at checkout. 24-hour returns on unopened boxes.</p></div></div><h2>Rating ${avg ? `· ★ ${avg} (${revs.length})` : ''}</h2><div id="rv-box"></div></div></section>`;
      bokeh('bokeh-prod', 'bokeh-pc', true);
      if (user && bought) {
        const box = document.getElementById('rv-box');
        box.innerHTML = `<div style="display:flex;align-items:center;gap:6px;flex-wrap:wrap" id="rv-stars">${[1, 2, 3, 4, 5].map(n => `<button type="button" data-star="${n}" aria-label="Rate ${n} star${n > 1 ? 's' : ''}" style="border:0;background:none;cursor:pointer;font-size:32px;line-height:1;padding:2px 4px;color:${n <= myStars ? '#e10600' : '#ccc'};transition:transform .12s,color .12s">★</button>`).join('')}<span id="rv-msg" class="muted" style="margin-left:8px;font-size:13px">${myStars ? 'Your rating: ' + myStars + ' ★' : 'Tap a star to rate'}</span></div>`;
        const btns = [...box.querySelectorAll('[data-star]')];
        const paint = v => btns.forEach(b => { b.style.color = +b.dataset.star <= v ? '#e10600' : '#ccc'; });
        btns.forEach(b => {
          b.onmouseenter = () => paint(+b.dataset.star);
          b.onmouseleave = () => paint(myStars);
          b.onclick = async () => {
            const rating = +b.dataset.star;
            document.getElementById('rv-msg').textContent = 'Saving…';
            try { await api('/products/' + id + '/reviews', 'POST', { rating }); route(); }
            catch (x) { document.getElementById('rv-msg').textContent = x.message; }
          };
        });
      } else if (user) {
        document.getElementById('rv-box').innerHTML = `<p class="muted" style="margin:0">Only customers who have purchased this model can leave a rating.</p>`;
      } else {
        document.getElementById('rv-box').innerHTML = `<p class="muted" style="margin:0"><a href="#/login" style="color:#111;text-decoration:underline">Sign in</a> after purchasing to rate this car.</p>`;
      }
    },
    cart: async () => { A.accSec = 'cart'; return user ? views.account() : (location.hash = '#/login'); },
    checkout: async () => {
      if (!user) return (location.hash = '#/login');
      if (!cart.length) return (location.hash = '#/cart');
      const a = user.address || {}, t = totals();
      let net = t.due, dm = 'delivery', shipFee = net >= 2999 ? 0 : null, shipNote = net >= 2999 ? 'Free shipping' : 'Enter 6-digit PIN for live Shiprocket rate';
      app.innerHTML = `<div class="acc-page"><div style="max-width:560px;margin:0 auto;padding:24px"><div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:18px;gap:12px"><h1 style="margin:0;font-size:26px;font-weight:700;letter-spacing:-.02em;color:var(--ink)">Checkout</h1><a href="#/cart" aria-label="Back to cart" title="Back to cart" style="display:inline-block;color:#111;text-decoration:none;font-size:32px;line-height:1;padding:2px 0">&#8592;</a></div><div class="acc-card"><h3 style="margin-top:0">Delivery &amp; Payment</h3><form id="ck" style="max-width:none"><div style="display:grid;grid-template-columns:1fr 1fr;gap:10px;margin-bottom:14px"><label style="display:flex;align-items:flex-start;gap:8px;padding:12px;border:1px solid var(--line);border-radius:12px;cursor:pointer;text-transform:none;letter-spacing:0;color:var(--ink)"><input type="radio" name="deliveryMethod" value="delivery" checked style="width:auto;margin-top:3px"><span><b>Shiprocket</b><small style="display:block;color:var(--mut);font-size:12px">By PIN code · Free ≥ ₹2,999</small></span></label><label style="display:flex;align-items:flex-start;gap:8px;padding:12px;border:1px solid var(--line);border-radius:12px;cursor:pointer;text-transform:none;letter-spacing:0;color:var(--ink)"><input type="radio" name="deliveryMethod" value="pickup" style="width:auto;margin-top:3px"><span><b>Self Pickup</b><small style="display:block;color:var(--mut);font-size:12px">Local handover · Free (₹0)</small></span></label></div><div id="ck-pickup" style="display:none;margin-bottom:12px"><label class="f">Pickup location<select class="t" name="pickupLocation" id="ck-ploc"><option value="Udupi">Udupi — 100% Available</option><option value="Mangalore">Mangalore — Contact us for availability</option><option value="Vittla">Vittla — Contact us for availability</option></select></label><div id="ck-pinfo" style="font-size:12.5px;line-height:1.5;padding:10px 12px;border-radius:10px;background:#e6f6ee;color:#14532d"></div></div><label class="f">Full name<input class="t" name="name" type="text" value="${esc(a.name || user.name || '')}" required></label><label class="f">Mobile (10 digits)<input class="t" name="phone" type="tel" value="${esc(a.phone || '')}" required pattern="[6-9][0-9]{9}"></label><div id="ck-addr"><label class="f">Address<input class="t" name="line1" type="text" value="${esc(a.line1 || '')}" required></label><div class="acc-grid acc-g2"><label class="f">City<input class="t" name="city" type="text" value="${esc(a.city || '')}" required></label><label class="f">State<input class="t" name="state" type="text" value="${esc(a.state || '')}" required></label></div><label class="f">PIN code<input class="t" name="pincode" id="ck-pin" type="text" value="${esc(a.pincode || '')}" required pattern="[1-9][0-9]{5}" maxlength="6"></label></div><div style="display:flex;gap:8px;margin:14px 0 6px"><input class="t" id="ck-cp" type="text" placeholder="Coupon code (e.g. PITSTOP10)" value="${esc(code)}" style="flex:1;text-transform:uppercase"><button class="acc-btn sm" type="button" id="ck-cpbtn">Apply</button></div><div id="ck-cmsg" style="font-size:12px;margin-bottom:8px;color:#14532d">${code ? 'Applied ' + esc(code) + ' (&minus;' + inr(t.d) + ')' : ''}</div><div style="margin:14px 0"><div class="acc-sum"><span>Subtotal (${cart.reduce((s, c) => s + c.qty, 0)})</span><span>${inr(t.sub)}</span></div><div class="acc-sum" id="ck-disc-row" ${t.d ? '' : 'style="display:none"'}><span>Discount</span><span id="ck-disc">&minus;${inr(t.d)}</span></div>${t.hasPreorder ? `<div class="acc-sum"><span>Pre-order booking (30%)</span><span id="ck-due">${inr(t.due)}</span></div><div class="acc-sum"><span>Balance on dispatch (70%)</span><span id="ck-bal">${inr(t.bal)}</span></div>` : ''}<div class="acc-sum"><span>Shipping</span><span id="ck-ship">${shipFee === 0 ? 'Free' : 'Enter PIN'}</span></div><div class="acc-sum t"><span>${t.hasPreorder ? 'Payable now' : 'Total'}</span><span id="ck-tot">${inr(net + (shipFee || 0))}</span></div></div><p id="ck-note" style="font-size:12px;color:var(--mut);margin:0 0 14px">${shipNote} &middot; Pay securely via Razorpay</p><button class="acc-btn red" id="ck-paybtn" type="submit" style="width:100%;height:44px">Pay securely ${inr(net + (shipFee || 0))}</button><div id="err" style="color:var(--red);font-size:13px;margin-top:10px;text-align:center"></div></form></div></div></div>`;
      const ckForm = document.getElementById('ck'), pinEl = document.getElementById('ck-pin'), addrBox = document.getElementById('ck-addr'), pickBox = document.getElementById('ck-pickup'), pLoc = document.getElementById('ck-ploc'), pInfo = document.getElementById('ck-pinfo');
      document.getElementById('ck-cpbtn').onclick = async () => {
        const cmsg = document.getElementById('ck-cmsg'), inpEl = document.getElementById('ck-cp');
        const c = inpEl.value.trim().toUpperCase();
        if (!c) { cp = null; code = ''; delete localStorage.code; cmsg.textContent = ''; }
        else {
          try {
            cp = await api('/coupon', 'POST', { code: c, subtotal: t.sub });
            code = cp.code; localStorage.code = code;
            const dAmt = Math.round(t.sub * cp.percent / 100);
            cmsg.style.color = '#14532d'; cmsg.textContent = 'Applied ' + cp.code + ' (' + cp.percent + '% off · −' + inr(dAmt) + ')';
          } catch (x) {
            cp = null; code = ''; delete localStorage.code; cmsg.style.color = 'var(--red)'; cmsg.textContent = x.message;
          }
        }
        const nt = totals(); net = nt.due;
        const dr = document.getElementById('ck-disc-row');
        if (nt.d) { dr.style.display = ''; document.getElementById('ck-disc').innerHTML = '&minus;' + inr(nt.d); }
        else dr.style.display = 'none';
        if (nt.hasPreorder) { const de = document.getElementById('ck-due'), be = document.getElementById('ck-bal'); if (de) de.textContent = inr(nt.due); if (be) be.textContent = inr(nt.bal); }
        fetchRate();
      };
      const syncPickup = () => {
        const loc = pLoc.value;
        if (loc === 'Udupi') {
          pInfo.style.background = '#e6f6ee'; pInfo.style.color = '#14532d';
          pInfo.innerHTML = '<b>Udupi: 100% Available.</b> Exact pickup location &amp; handover timing will be shared after confirmation.';
        } else {
          pInfo.style.background = '#fff6cc'; pInfo.style.color = '#7a6200';
          pInfo.innerHTML = `<b>${esc(loc)}:</b> Please <a href="#/info/contact" style="color:inherit;text-decoration:underline;font-weight:600">contact us</a> (pitstop.contacts@gmail.com) to confirm product availability in ${esc(loc)} before pickup.`;
        }
      };
      pLoc.addEventListener('change', syncPickup); syncPickup();
      const syncShip = () => {
        const sTxt = dm === 'pickup' ? 'Free (Self Pickup)' : (shipFee === 0 ? 'Free' : (shipFee == null ? 'Enter PIN' : inr(shipFee)));
        const tot = net + (dm === 'pickup' ? 0 : (shipFee || 0));
        document.getElementById('ck-ship').textContent = sTxt;
        document.getElementById('ck-tot').textContent = inr(tot);
        document.getElementById('ck-paybtn').textContent = 'Pay securely ' + inr(tot);
        document.getElementById('ck-note').textContent = shipNote + ' · Pay securely via Razorpay';
      };
      const fetchRate = async () => {
        if (dm === 'pickup') { shipFee = 0; shipNote = 'Self Pickup / Local Handover (No courier needed)'; return syncShip(); }
        if (net >= 2999) { shipFee = 0; shipNote = 'Free shipping unlocked on orders ₹2,999+'; return syncShip(); }
        const pin = (pinEl.value || '').trim();
        if (!/^[1-9]\d{5}$/.test(pin)) { shipFee = null; shipNote = 'Enter a valid 6-digit PIN for live Shiprocket rate'; return syncShip(); }
        document.getElementById('ck-ship').textContent = 'Checking…';
        try {
          const r = await api('/shipping/rate?pincode=' + encodeURIComponent(pin) + '&subtotal=' + net + '&method=delivery');
          shipFee = r.shipping || 0;
          shipNote = (r.courier || 'Shiprocket') + (r.etd ? ' · Est. ' + r.etd : '');
        } catch { shipFee = 99; shipNote = 'Standard shipping rate'; }
        syncShip();
      };
      ckForm.querySelectorAll('input[name="deliveryMethod"]').forEach(r => r.addEventListener('change', () => {
        dm = r.value;
        const req = dm === 'delivery';
        addrBox.style.display = req ? '' : 'none';
        pickBox.style.display = req ? 'none' : '';
        addrBox.querySelectorAll('input').forEach(i => { i.required = req; });
        fetchRate();
      }));
      pinEl.addEventListener('input', () => { if (/^[1-9]\d{5}$/.test(pinEl.value.trim())) fetchRate(); });
      fetchRate();
      ckForm.onsubmit = async e => {
        e.preventDefault();
        const err = document.getElementById('err'), payBtn = document.getElementById('ck-paybtn');
        err.textContent = '';
        const d = Object.fromEntries(new FormData(e.target));
        payBtn.disabled = true;
        try {
          if (!window.Razorpay) await new Promise((ok, no) => { const s = document.createElement('script'); s.src = 'https://checkout.razorpay.com/v1/checkout.js'; s.onload = ok; s.onerror = () => no(new Error('Could not load Razorpay')); document.body.appendChild(s); });
          const o = await api('/orders', 'POST', { items: cart, code, address: d, deliveryMethod: d.deliveryMethod });
          const rzp = new window.Razorpay({
            key: o.keyId,
            amount: o.amount,
            currency: o.currency,
            name: 'Pit Stop',
            description: 'Order #' + String(o.orderId).slice(-6).toUpperCase(),
            order_id: o.rzpOrderId,
            prefill: { name: d.name || '', email: (user && user.email) || '', contact: d.phone || '' },
            theme: { color: '#e10600' },
            modal: { ondismiss: () => { err.textContent = 'Payment cancelled. You can try again.'; payBtn.disabled = false; } },
            handler: async res => {
              try {
                await api('/orders/verify', 'POST', { orderId: o.orderId, ...res });
                cart = []; save(); location.hash = '#/order/' + o.orderId;
              } catch (vx) { err.textContent = vx.message; payBtn.disabled = false; }
            }
          });
          rzp.on('payment.failed', res => { err.textContent = (res.error && res.error.description) || 'Payment failed'; payBtn.disabled = false; });
          rzp.open();
        } catch (x) { err.textContent = x.message; payBtn.disabled = false; }
      };
    },
    login: async () => {
      app.innerHTML = `<div class="auth-wrap"><div class="auth-card"><h1>Sign in</h1><div id="auth-f"></div>${window.__G_CID ? '<div class="auth-div">or</div><div id="g-btn" class="auth-g"></div>' : ''}<p class="auth-links"><a href="#/register">Create account</a><span>·</span><a href="#/forgot">Forgot password?</a></p></div></div>`;
      const box = document.getElementById('auth-f');
      box.innerHTML = `<form id="lf">${inp('email', 'Email', 'email', '', 'required placeholder="you@example.com"')}${inp('password', 'Password', 'password', '', 'required placeholder="••••••••"')}<p class="err" id="err"></p><button class="btn">Sign in</button></form>`;
      document.getElementById('lf').onsubmit = async e => { e.preventDefault(); try { const r = await api('/auth/login', 'POST', Object.fromEntries(new FormData(e.target))); localStorage.tok = r.token; await boot(); location.hash = '#/account'; } catch (x) { document.getElementById('err').textContent = x.message; } };
      renderGoogleBtn();
    },
    register: async () => {
      app.innerHTML = `<div class="auth-wrap"><div class="auth-card"><h1>Create account</h1><div id="auth-f"></div>${window.__G_CID ? '<div class="auth-div">or</div><div id="g-btn" class="auth-g"></div>' : ''}<p class="auth-links"><a href="#/login">Already have an account? Sign in</a></p></div></div>`;
      const box = document.getElementById('auth-f');
      box.innerHTML = `<form id="rf">${inp('name', 'Full name', 'text', '', 'required placeholder="Your name"')}${inp('email', 'Email', 'email', '', 'required placeholder="you@example.com"')}${inp('password', 'Password (8+ chars)', 'password', '', 'required minlength="8" placeholder="At least 8 characters"')}<p class="err" id="err"></p><button class="btn">Create account</button></form>`;
      document.getElementById('rf').onsubmit = async e => { e.preventDefault(); try { const r = await api('/auth/register', 'POST', Object.fromEntries(new FormData(e.target))); localStorage.tok = r.token; await boot(); location.hash = '#/account'; } catch (x) { document.getElementById('err').textContent = x.message; } };
      renderGoogleBtn();
    },
    forgot: async () => {
      app.innerHTML = `<div class="auth-wrap"><div class="auth-card"><h1>Reset password</h1><form id="ff">${inp('email', 'Email', 'email', '', 'required placeholder="you@example.com"')}<p class="err" id="err"></p><button class="btn">Send reset link</button></form><p class="auth-links"><a href="#/login">Back to sign in</a></p></div></div>`;
      document.getElementById('ff').onsubmit = async e => { e.preventDefault(); try { await api('/auth/forgot', 'POST', Object.fromEntries(new FormData(e.target))); document.getElementById('err').textContent = 'If that email exists, a link is on its way.'; } catch (x) { document.getElementById('err').textContent = x.message; } };
    },
    reset: async t => { app.innerHTML = '<h1>New password</h1>'; form('pf', inp('password', 'New password', 'password', '', 'required minlength="8"'), 'Save', async d => { await api('/auth/reset', 'POST', { token: t, password: d.password }); location.hash = '#/login'; }); },
    account: async () => {
      if (!user) return (location.hash = '#/login');
      const missingCartIds = cart.filter(c => !c.image).map(c => c.id);
      const [orders, wishItems, cartProds] = await Promise.all([
        api('/orders/mine'),
        user.wishlist && user.wishlist.length ? api('/products?ids=' + user.wishlist.join(',')) : Promise.resolve([]),
        missingCartIds.length ? api('/products?ids=' + missingCartIds.join(',')) : Promise.resolve([])
      ]);
      if (cartProds.length) {
        const byId = Object.fromEntries(cartProds.map(p => [p._id, p]));
        let changed = false;
        cart.forEach(c => { if (!c.image && byId[c.id] && byId[c.id].image) { c.image = byId[c.id].image; changed = true; } });
        if (changed) save();
      }
      const a = user.address || {}, parts = String(user.name || 'U').trim().split(/\s+/);
      const initials = (parts[0][0] + (parts[1] ? parts[1][0] : '')).toUpperCase();
      const joined = user.createdAt ? new Date(user.createdAt).toLocaleDateString('en-IN', { month: 'long', year: 'numeric' }) : '';
      const avColors = [['#fde8e8', '#b91c1c', '#fecaca'], ['#e0f2fe', '#0369a1', '#bae6fd'], ['#dcfce7', '#15803d', '#bbf7d0'], ['#fef3c7', '#b45309', '#fde68a'], ['#f3e8ff', '#7e22ce', '#e9d5ff'], ['#ffedd5', '#c2410c', '#fed7aa']];
      const [avBg, avFg, avBd] = avColors[[...String(user.email || user.name || '0')].reduce((s, c) => s + c.charCodeAt(0), 0) % avColors.length];
      let accSec = A.accSec || 'overview';
      const statusCls = s => s === 'delivered' || s === 'confirmed' ? '' : (s === 'cancelled' ? 'bad' : 'warn');
      const fmtDate = dt => new Date(dt).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' });
      const ordTbl = list => list.length ? `<table class="acc-tbl"><thead><tr><th>Order</th><th class="hm">Date</th><th class="hm">Items</th><th>Total</th><th>Status</th></tr></thead><tbody>${list.map(o => `<tr><td class="id"><a href="#/order/${o._id}">#${o._id.slice(-6).toUpperCase()}</a></td><td class="hm">${fmtDate(o.createdAt)}</td><td class="hm">${(o.items || []).reduce((n, i) => n + (i.qty || 1), 0)}</td><td class="tot">${inr(o.total)}</td><td><span class="acc-status ${statusCls(o.status)}">${esc(o.status)}</span></td></tr>`).join('')}</tbody></table>` : '<div class="acc-empty">No orders placed yet. <a href="#/shop" style="color:var(--ink);text-decoration:underline">Browse cars &rarr;</a></div>';
      app.innerHTML = `<div class="acc-page"><div class="acc-inner">
        <nav class="acc-tabs" aria-label="Account">
          <button type="button" data-go="overview">Overview</button>
          <button type="button" data-go="orders">Orders</button>
          <button type="button" data-go="wishlist">Wishlist</button>
          <button type="button" data-go="cart">Cart</button>
          <button type="button" data-go="addresses">Addresses &amp; contact</button>
          ${user.role === 'admin' ? '<a href="#/admin">Admin</a>' : ''}
        </nav>
        <section class="acc-sec" id="acc-overview">
          <div class="acc-stats" aria-label="Account summary">
            <button type="button" class="acc-stat" data-go="orders"><b>${orders.length}</b><span>Orders placed</span></button>
            <button type="button" class="acc-stat" data-go="wishlist"><b data-ac="wish">0</b><span>In wishlist</span></button>
            <button type="button" class="acc-stat" data-go="cart"><b data-ac="cart">0</b><span>In cart</span></button>
          </div>
          <div class="acc-block">
            <div class="acc-bhead"><h2>Recent orders</h2>${orders.length ? '<button type="button" class="acc-link" data-go="orders">View all</button>' : ''}</div>
            ${ordTbl(orders.slice(0, 3))}
          </div>
          <div class="acc-block">
            <div class="acc-bhead"><h2>Delivery address</h2></div>
            <div class="acc-addr">
              ${a.line1 ? `<p><strong>${esc(a.name || user.name)}</strong>${esc([a.line1, a.city, a.state, a.pincode].filter(Boolean).join(', '))}${a.phone ? ' · ' + esc(a.phone) : ''}</p><button type="button" class="acc-pillbtn" data-go="addresses">Edit address</button>` : '<p><strong>No address saved yet</strong>Add one for faster checkout.</p><button type="button" class="acc-pillbtn" data-go="addresses">Add address</button>'}
            </div>
          </div>
          <div class="acc-outwrap"><button type="button" class="acc-outlink" data-out>Sign out</button></div>
        </section>
        <section class="acc-sec" id="acc-orders">
          <h1>Orders</h1><p class="acc-sub">Track and revisit your past purchases.</p>
          ${ordTbl(orders)}
        </section>
        <section class="acc-sec" id="acc-wishlist">
          <h1>Wishlist</h1><p class="acc-sub">Cars you are saving for later.</p>
          <div class="acc-grid acc-g3" id="acc-wlist"></div>
        </section>
        <section class="acc-sec" id="acc-cart">
          <h1>Your cart</h1><p class="acc-sub">Review items before checkout.</p>
          <div class="acc-grid" style="grid-template-columns:minmax(0,1.6fr) minmax(0,1fr);align-items:start" id="acc-cartgrid">
            <div class="acc-card" id="acc-clist"></div>
            <div class="acc-card"><h2>Summary</h2>
              <div class="acc-sum"><span>Subtotal</span><span id="acc-sub">₹0</span></div>
              <div class="acc-sum" id="acc-disc-row" style="display:none"><span>Discount</span><span id="acc-disc">₹0</span></div>
              <div class="acc-sum"><span>Shipping</span><span id="acc-ship">₹0</span></div>
              <div class="acc-sum t"><span>Total</span><span id="acc-tot">₹0</span></div>
              <a class="acc-btn red" style="width:100%;margin-top:14px" id="acc-co" href="#/checkout">Secure checkout</a>
              <p style="font-size:12px;color:var(--mut);margin:10px 0 0">Payments are processed and verified securely through Razorpay.</p>
            </div>
          </div>
        </section>
        <section class="acc-sec" id="acc-addresses">
          <h1>Addresses &amp; contact</h1><p class="acc-sub">Where we deliver and how we reach you.</p>
          <div class="acc-grid acc-g2" style="margin-bottom:14px">
            <div class="acc-card"><h2>Contact</h2>
              <div class="acc-row"><span style="color:var(--mut)">Name</span><span>${esc(user.name)}</span></div>
              <div class="acc-row"><span style="color:var(--mut)">Email</span><span>${esc(user.email)} <span class="acc-tag ok">Verified</span></span></div>
              <div class="acc-row"><span style="color:var(--mut)">Phone</span><span>${a.phone ? esc(a.phone) : '<span style="color:var(--mut)">Not added</span>'}</span></div>
            </div>
            <form class="acc-card" id="acc-af" style="max-width:none"><h2>Edit profile &amp; address</h2>
              <label class="f">Full name<input class="t" name="name" value="${esc(user.name)}" required autocomplete="name"></label>
              <label class="f">Phone (10 digits)<input class="t" name="phone" type="tel" value="${esc(a.phone || '')}" placeholder="98XXXXXXXX"></label>
              <label class="f">Street address<input class="t" name="line1" value="${esc(a.line1 || '')}" placeholder="Flat, street, area" autocomplete="street-address"></label>
              <div class="acc-grid acc-g2" style="gap:10px"><label class="f">City<input class="t" name="city" value="${esc(a.city || '')}" placeholder="City"></label><label class="f">State<input class="t" name="state" value="${esc(a.state || '')}" placeholder="State"></label></div>
              <label class="f">PIN code<input class="t" name="pincode" inputmode="numeric" maxlength="6" value="${esc(a.pincode || '')}" placeholder="6-digit PIN"></label>
              <button class="acc-btn" style="width:100%">Save address</button>
            </form>
          </div>
          ${a.line1 ? `<div class="acc-card"><h2>Saved address</h2><div class="acc-row"><div><b>${esc(a.name || user.name)}</b> <span class="acc-tag">Default</span><div style="color:var(--mut);font-size:14px">${esc([a.line1, a.city, a.state, a.pincode].filter(Boolean).join(', '))}${a.phone ? ' · ' + esc(a.phone) : ''}</div></div></div></div>` : ''}
        </section>
      </div><div class="acc-toast" id="acc-toast" role="status"></div></div>`;
      const page = app.querySelector('.acc-page');
      let wList = wishItems.slice();
      const toast = m => { const t = document.getElementById('acc-toast'); if (!t) return; t.textContent = m; t.classList.add('show'); clearTimeout(toast.h); toast.h = setTimeout(() => t.classList.remove('show'), 1800); };
      const goSec = id => {
        if (!document.getElementById('acc-' + id)) id = 'overview';
        accSec = A.accSec = id;
        page.querySelectorAll('.acc-sec').forEach(s => s.classList.toggle('on', s.id === 'acc-' + id));
        page.querySelectorAll('[data-go]').forEach(b => { if (b.dataset.go === id) b.setAttribute('aria-current', 'page'); else b.removeAttribute('aria-current'); });
        window.scrollTo(0, 0);
      };
      const renderLists = () => {
        document.getElementById('acc-wlist').innerHTML = wList.length ? wList.map(p => `<div class="acc-card acc-pc"><a href="#/p/${p._id}" class="acc-pimg">${p.image ? `<img src="${esc(p.image)}" alt="${esc(p.name)}">` : `<span style="color:${esc(p.color || '#999')}">●</span>`}</a><div><b>${esc(p.name)}</b><div style="font-size:13px;color:var(--mut)">${esc(p.brand)} · ${esc(p.scale)}</div></div><div class="acc-price">${inr(p.price)}</div><div style="display:flex;gap:8px"><button class="acc-btn red sm" style="flex:1" data-mv="${p._id}" ${p.stock < 1 ? 'disabled' : ''}>Move to cart</button><button class="acc-btn ghost sm" data-rw="${p._id}" aria-label="Remove ${esc(p.name)}">✕</button></div></div>`).join('') : '<div class="acc-card acc-empty" style="grid-column:1/-1">Your wishlist is empty.</div>';
        document.getElementById('acc-clist').innerHTML = cart.length ? cart.map((c, idx) => `<div class="acc-row"><div style="display:flex;gap:12px;align-items:center"><div class="acc-thumb">${c.image ? `<img src="${esc(c.image)}" alt="${esc(c.name)}">` : '<span style="color:#999">●</span>'}</div><div><a href="#/p/${c.id}" style="font-weight:700;text-decoration:none">${esc(c.name)}</a>${(c.preorder || c.stock < 1) ? ' <span class="acc-tag" style="background:#fde8e8;color:var(--red)">Pre-order 30%</span>' : ''}<div style="font-size:13px;color:var(--mut)">${inr(c.price)} each${(c.preorder || c.stock < 1) ? ' · Pay ' + inr(Math.round(c.price * 0.3)) + ' now' : ''}</div></div></div><div style="display:flex;gap:10px;align-items:center"><div class="acc-qty"><button data-q="${idx}" data-d="-1" aria-label="Decrease">−</button><span>${c.qty}</span><button data-q="${idx}" data-d="1" aria-label="Increase">+</button></div><button class="acc-btn ghost sm" data-rc="${idx}" aria-label="Remove ${esc(c.name)}">✕</button></div></div>`).join('') : '<div class="acc-empty">Your cart is empty.</div>';
        const t = totals();
        document.getElementById('acc-sub').textContent = inr(t.sub);
        const dr = document.getElementById('acc-disc-row');
        if (t.d) { dr.style.display = 'flex'; document.getElementById('acc-disc').textContent = '−' + inr(t.d); } else dr.style.display = 'none';
        document.getElementById('acc-ship').textContent = (t.due >= 2999 || !cart.length) ? 'Free' : 'At checkout';
        document.getElementById('acc-tot').textContent = t.hasPreorder ? `${inr(t.due)} now (Bal ${inr(t.bal)})` : inr(t.due);
        const co = document.getElementById('acc-co');
        if (!cart.length) { co.style.opacity = '.4'; co.style.pointerEvents = 'none'; } else { co.style.opacity = ''; co.style.pointerEvents = ''; }
        const cc = cart.reduce((n, c) => n + c.qty, 0);
        page.querySelectorAll('[data-ac="wish"]').forEach(el => (el.textContent = wList.length));
        page.querySelectorAll('[data-ac="cart"]').forEach(el => (el.textContent = cc));
      };
      page.addEventListener('click', async e => {
        const b = e.target.closest('button'); if (!b) return;
        if (b.dataset.go) return goSec(b.dataset.go);
        if (b.hasAttribute('data-out')) return A.logout();
        if (b.dataset.mv) {
          const item = wList.find(p => p._id === b.dataset.mv);
          if (item) {
            A.cache[item._id] = item; A.add(item._id, 1);
            user.wishlist = await api('/wish/' + item._id, 'POST').catch(() => user.wishlist);
            wList = wList.filter(p => p._id !== item._id);
            renderLists(); toast('Moved to cart');
          }
        } else if (b.dataset.rw) {
          const id = b.dataset.rw;
          user.wishlist = await api('/wish/' + id, 'POST').catch(() => user.wishlist);
          wList = wList.filter(p => p._id !== id);
          renderLists(); toast('Removed from wishlist');
        } else if (b.dataset.q !== undefined) {
          const idx = +b.dataset.q, d = +b.dataset.d;
          if (cart[idx]) { cart[idx].qty = Math.max(1, Math.min(10, cart[idx].qty + d)); save(); renderLists(); }
        } else if (b.dataset.rc !== undefined) {
          cart.splice(+b.dataset.rc, 1); save(); renderLists();
        }
      });
      document.getElementById('acc-af').onsubmit = async ev => {
        ev.preventDefault();
        const f = Object.fromEntries(new FormData(ev.target)), { name, ...address } = f;
        try { user = await api('/me', 'PUT', { name, address: { name, ...address } }); toast('Address saved'); }
        catch (x) { toast(x.message); }
      };
      renderLists(); goSec(accSec);
    },
    order: async id => {
      if (location.hash.includes('cf_verify=1')) {
        try { await api('/orders/verify', 'POST', { orderId: id }); cart = []; save(); } catch {}
      }
      const o = await api('/orders/' + id);
      const pids = [...new Set((o.items || []).map(i => i.product).filter(Boolean))];
      const prods = pids.length ? await api('/products?ids=' + pids.join(',')).catch(() => []) : [];
      const imgById = Object.fromEntries(prods.map(p => [String(p._id), p.image]));
      const st = ['confirmed', 'packed', 'shipped', 'delivered'];
      const curIdx = st.indexOf(o.status);
      const placedDate = new Date(o.createdAt).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' });
      const carSvg = '<svg width="40" height="40" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linecap="round" stroke-linejoin="round"><path d="M3 15l1.6-4.6A2 2 0 0 1 6.5 9h11a2 2 0 0 1 1.9 1.4L21 15v3H3z"/><circle cx="7.5" cy="18" r="1.8" fill="#fff"/><circle cx="16.5" cy="18" r="1.8" fill="#fff"/></svg>';
      const trackHtml = o.status === 'cancelled'
        ? '<p style="margin:0 0 28px"><span class="acc-tag" style="background:#fde8e8;color:var(--red);font-weight:600">Order cancelled</span></p>'
        : `<div class="ord-track">${st.map((s, i) => `<div class="ord-step ${i <= curIdx ? 'done' : ''}">${s}</div>`).join('')}</div>`;
      app.innerHTML = `<div class="acc-page"><div class="ord-page">
        <a href="#/account" onclick="A.accSec='orders'" class="ord-back">&larr; All orders</a>
        <div class="ord-title">
          <div><h1>Order #${id.slice(-6).toUpperCase()}</h1><p>${o.paid ? (o.isPreorder && o.balanceDue ? `Pre-order booked (30% paid · Balance due: ${inr(o.balanceDue)})` : 'Payment received. Thank you!') : 'Awaiting payment'}</p></div>
          <div class="ord-placed">Placed on<b>${placedDate}</b></div>
        </div>
        ${trackHtml}
        <div class="ord-grid">
          <div>
            <section class="ord-sec" aria-labelledby="ord-it">
              <h2 id="ord-it">Items</h2>
              ${o.items.map(i => {
                const img = imgById[String(i.product)] || '';
                return `<div class="ord-item"><div class="ord-thumb" aria-hidden="true">${img ? `<img src="${esc(img)}" alt="${esc(i.name)}">` : carSvg}</div><div><div class="nm">${esc(i.name)}</div><div class="q">${i.qty} &times; ${inr(i.price)}</div></div><div class="p">${inr(i.price * i.qty)}</div></div>`;
              }).join('')}
            </section>
            ${o.trackingId || (o.srActivities && o.srActivities.length) || o.srOrderId ? `<section class="ord-sec"><h2>Shipment tracking</h2>${o.trackingId ? `<div class="acc-row"><span><b>${esc(o.courier || 'Shiprocket')}</b> &middot; ${esc(o.trackingId)}</span>${o.trackingUrl ? `<a class="acc-btn sm" href="${esc(o.trackingUrl)}" target="_blank" rel="noopener">Track live &rarr;</a>` : ''}</div>` : `<p style="color:var(--mut);margin:0 0 8px">Order registered with Shiprocket${o.srStatus ? ' · ' + esc(o.srStatus) : ' · Preparing for dispatch'}</p>`}${(o.srActivities && o.srActivities.length) ? `<div style="margin-top:10px">${o.srActivities.map(a => `<div class="acc-row" style="padding:8px 0;font-size:13px"><div><b>${esc(a['sr-status-label'] || a.activity || a.status || '')}</b>${a.location ? ` <span style="color:var(--mut)">&middot; ${esc(a.location)}</span>` : ''}</div><span style="color:var(--mut)">${esc(a.date || '')}</span></div>`).join('')}</div>` : ''}</section>` : ''}
            ${o.paid && o.status !== 'cancelled' ? `<details class="ord-help">
              <summary>Problem with this order? <u>Request a return</u></summary>
              <p class="ord-note">Requests are reviewed by our team against the <a href="#/info/shipping">return policy</a>. If the item arrived damaged, describe the damage clearly so we can approve it faster.</p>
              <form id="retf" style="max-width:none">
                <div class="ord-fld"><label for="rs">Reason</label><select id="rs" name="reason"><option value="Damaged">Damaged</option><option value="Wrong item">Wrong item</option><option value="Other">Other</option></select></div>
                <div class="ord-fld"><label for="dt">Tell us what happened (at least 20 characters)</label><textarea id="dt" name="details" required minlength="20"></textarea></div>
                <label class="ord-chk" for="pc"><input type="checkbox" id="pc"><span>I have read the <a href="#/info/shipping">return policy</a> and the details above are correct.</span></label>
                <button class="acc-btn" id="sb" type="submit" disabled>Submit request</button>
                <div id="err" style="font-size:13px;margin-top:12px;color:var(--red)"></div>
              </form>
            </details>` : ''}
          </div>
          <aside class="ord-aside">
            <section class="acc-card" aria-labelledby="ord-sm">
              <h2 id="ord-sm">Summary</h2>
              ${o.subtotal != null ? `<div class="acc-sum"><span>Subtotal</span><span>${inr(o.subtotal)}</span></div>` : ''}
              ${o.discount ? `<div class="acc-sum"><span>Discount</span><span>&minus;${inr(o.discount)}</span></div>` : ''}
              ${o.shipping != null ? `<div class="acc-sum"><span>Shipping</span><span>${o.shipping ? inr(o.shipping) : 'Free'}</span></div>` : ''}
              <div class="acc-sum t"><span>Total</span><span>${inr(o.total)}</span></div>
            </section>
            <section class="acc-card" aria-labelledby="ord-da">
              <h2 id="ord-da">${o.deliveryMethod === 'pickup' ? 'Pickup details' : 'Delivery address'}</h2>
              <div class="ord-addr"><b>${esc(o.address.name)}</b>${o.deliveryMethod === 'pickup' ? `${esc(o.address.line1 || 'Self Pickup')}<br>We will share exact pickup point &amp; timing via phone/email.` : `${esc(o.address.line1)}<br>${esc(o.address.city)}, ${esc(o.address.state)} ${esc(o.address.pincode)}`}${o.address.phone ? '<br>' + esc(o.address.phone) : ''}</div>
            </section>
          </aside>
        </div>
      </div></div>`;
      const rf = document.getElementById('retf');
      if (rf) {
        const dt = document.getElementById('dt'), pc = document.getElementById('pc'), sb = document.getElementById('sb');
        const upd = () => { sb.disabled = !(pc.checked && dt.value.trim().length >= 20); };
        dt.addEventListener('input', upd);
        pc.addEventListener('change', upd);
        rf.onsubmit = async e => {
          e.preventDefault();
          const err = document.getElementById('err');
          try {
            await api('/returns', 'POST', { orderId: id, ...Object.fromEntries(new FormData(e.target)) });
            err.style.color = 'var(--ok)';
            err.textContent = 'Return request submitted.';
            rf.reset();
            upd();
          } catch (x) {
            err.style.color = 'var(--red)';
            err.textContent = x.message;
          }
        };
      }
    },
    wish: async () => { A.accSec = 'wishlist'; return user ? views.account() : (location.hash = '#/login'); },
    admin: async () => {
      if (!user || user.role !== 'admin') return (app.innerHTML = '<h1>Admins only</h1>');
      const [d, ps] = await Promise.all([api('/admin/all'), api('/products?all=1')]), e = A.edit || {}, tab = A.tab || 'products';
      const lowStock = ps.filter(p => p.stock < 4).length, openRet = (d.returns || []).filter(r => r.status === 'requested').length;
      const tabs = [
        ['products', `Products (${ps.length})`],
        ['orders', `Orders (${d.orders.length})`],
        ['returns', `Returns (${(d.returns || []).length})`],
        ['coupons', `Coupons (${d.coupons.length})`],
        ['inquiries', `Inquiries (${(d.inquiries || []).length})`],
        ['customers', `Customers (${d.customers.length})`]
      ];
      app.innerHTML = `<div class="acc-page"><div class="adm-wrap"><h1>Admin</h1>
      <div class="adm-stats">
        <div class="adm-stat"><small>Revenue</small><b>${inr(d.revenue)}</b></div>
        <div class="adm-stat"><small>Orders</small><b>${d.orders.length}</b></div>
        <div class="adm-stat"><small>Products</small><b>${ps.length}</b></div>
        <div class="adm-stat"><small>Low Stock</small><b style="${lowStock ? 'color:#c8102e' : ''}">${lowStock}</b></div>
        <div class="adm-stat"><small>Open Returns</small><b>${openRet}</b></div>
        <div class="adm-stat"><small>Customers</small><b>${d.customers.length}</b></div>
      </div>
      <div class="adm-tabs">${tabs.map(([id, lbl]) => `<button type="button" class="adm-tab${tab === id ? ' on' : ''}" onclick="A.setTab('${id}')">${lbl}</button>`).join('')}</div>
      <div id="adm-body"></div></div></div>`;
      const body = document.getElementById('adm-body');
      if (tab === 'products') {
        const showForm = A.showForm || !!e._id;
        body.innerHTML = `<div class="adm-bar"><input id="adm-q" placeholder="Search products by name, brand or SKU…" value="${esc(A.q || '')}"><button type="button" class="btn" onclick="A.toggleForm(${!showForm})">${showForm ? 'Close form' : '+ Add product'}</button></div>`
          + (showForm ? `<div class="adm-panel"><h2 style="margin:0 0 14px">${e._id ? 'Edit product' : 'Add new product'}</h2><form id="pf" class="adm-form">${inp('name', 'Name', 'text', e.name, 'required') + inp('brand', 'Brand', 'text', e.brand) + inp('sku', 'SKU', 'text', e.sku)}<label>Category<select name="category">${CATS.map(c => `<option ${c === e.category ? 'selected' : ''}>${c}</option>`).join('')}</select></label><label>Scale<select name="scale">${['1:18', '1:24', '1:43', '1:64'].map(c => `<option ${c === e.scale ? 'selected' : ''}>${c}</option>`).join('')}</select></label>${inp('price', 'Price (₹)', 'number', e.price, 'required min="1"') + inp('originalPrice', 'Original Price / MRP (₹)', 'number', e.originalPrice, 'min="0"') + inp('stock', 'Stock', 'number', e.stock, 'required min="0"') + inp('material', 'Material', 'text', e.material) + inp('ageRating', 'Age rating', 'text', e.ageRating) + inp('color', 'Colour', 'color', e.color || '#111111')}<label class="full">Image filename or URL<input name="image" type="text" placeholder="e.g. ferrari.png (put file in public/img)" value="${esc(e.image || '')}"></label><label class="full">Description<input name="description" type="text" value="${esc(e.description || '')}"></label><div class="full adm-checks"><label style="display:flex;align-items:center;gap:8px"><input type="checkbox" name="limited" style="width:auto" ${e.limited ? 'checked' : ''}> Limited edition</label><label style="display:flex;align-items:center;gap:8px"><input type="checkbox" name="isActive" style="width:auto" ${e.isActive !== false ? 'checked' : ''}> Active in store</label></div><p class="err full" id="err" style="margin:0"></p><div class="full" style="display:flex;gap:10px;flex-wrap:wrap"><button class="btn">${e._id ? 'Update product' : 'Save product'}</button><button type="button" class="btn o" onclick="A.toggleForm(false)">Cancel</button></div></form></div>` : '')
          + `<div id="adm-plist"></div>`;
        if (showForm) {
          document.getElementById('pf').onsubmit = async ev => {
            ev.preventDefault();
            try {
              const f = Object.fromEntries(new FormData(ev.target));
              const b = { ...f, price: +f.price, originalPrice: f.originalPrice ? +f.originalPrice : undefined, stock: +f.stock, limited: !!f.limited, isActive: !!f.isActive };
              await api(e._id ? '/products/' + e._id : '/products', e._id ? 'PUT' : 'POST', b);
              A.edit = null; A.showForm = false; route();
            } catch (x) { document.getElementById('err').textContent = x.message; }
          };
        }
        const renderP = () => {
          const ql = (A.q || '').trim().toLowerCase();
          const list = ql ? ps.filter(p => (p.name + ' ' + (p.brand || '') + ' ' + (p.sku || '')).toLowerCase().includes(ql)) : ps;
          document.getElementById('adm-plist').innerHTML = list.map(p => `<div class="adm-card"><div class="adm-card-main"><b>${esc(p.name)}</b>${p.sku ? ` <small class="muted">(${esc(p.sku)})</small>` : ''}${p.isActive === false ? ' <span class="adm-pill low">Hidden</span>' : ''}<div class="muted" style="font-size:13px">${esc(p.brand)} · ${esc(p.category)} · ${esc(p.scale)}</div></div><div class="adm-card-actions"><b>${p.originalPrice > p.price ? `<s class="muted" style="font-weight:400;margin-right:5px">${inr(p.originalPrice)}</s>` : ''}${inr(p.price)}</b><span class="adm-pill${p.stock < 4 ? ' low' : ''}">Stock: ${p.stock}</span><button type="button" class="btn o" style="padding:6px 12px;font-size:13px" onclick="A.editp('${p._id}')">Edit</button><button type="button" class="btn o" style="padding:6px 12px;font-size:13px;border-color:#522;color:#ff6b6b" onclick="A.delp('${p._id}')">Delete</button></div></div>`).join('') || '<p class="muted">No matching products.</p>';
        };
        renderP();
        document.getElementById('adm-q').oninput = ev => { A.q = ev.target.value; renderP(); };
      } else if (tab === 'orders') {
        body.innerHTML = d.orders.map(o => `<div class="adm-card"><div class="adm-card-main"><a href="#/order/${o._id}"><b>#${o._id.slice(-6).toUpperCase()}</b></a> · ${esc(o.user && o.user.name)} · <b>${inr(o.total)}</b>${o.deliveryMethod === 'pickup' ? ' <span class="adm-pill">Self Pickup</span>' : ''}${o.srOrderId ? ` <span class="adm-pill">SR #${o.srOrderId}</span>` : ''}<div class="muted" style="font-size:12px">${new Date(o.createdAt).toLocaleDateString('en-IN')}</div></div><div class="adm-card-actions"><form onsubmit="event.preventDefault();A.track('${o._id}',this)" class="adm-track"><input name="courier" placeholder="Courier" value="${esc(o.courier || '')}"><input name="trackingId" placeholder="Tracking ID" value="${esc(o.trackingId || '')}"><button class="btn o" style="padding:8px 14px">Save</button></form>${o.deliveryMethod === 'pickup' ? '' : `<button type="button" class="btn o" style="padding:8px 14px" onclick="A.shiprocket('${o._id}')">${o.srAwb ? 'Synced' : o.srOrderId ? 'Assign AWB' : 'Shiprocket'}</button>`}<select style="width:auto" onchange="A.status('${o._id}',this.value)">${[...STEPS, 'cancelled'].map(s => `<option ${s === o.status ? 'selected' : ''}>${s}</option>`).join('')}</select></div></div>`).join('') || '<p class="muted">No orders yet.</p>';
      } else if (tab === 'returns') {
        body.innerHTML = (d.returns || []).map(r => `<div class="adm-card"><div class="adm-card-main"><b>Order #${String(r.order).slice(-6).toUpperCase()}</b> · ${esc(r.user && r.user.name)}<div>${esc(r.reason)} <span class="muted">${esc(r.details)}</span></div></div><div class="adm-card-actions"><select style="width:auto" onchange="A.retStatus('${r._id}',this.value)">${['requested', 'approved', 'rejected', 'refunded'].map(s => `<option ${s === r.status ? 'selected' : ''}>${s}</option>`).join('')}</select></div></div>`).join('') || '<p class="muted">No return requests.</p>';
      } else if (tab === 'coupons') {
        body.innerHTML = `<div class="adm-panel"><h2 style="margin:0 0 12px">Add discount code</h2><form id="cf" class="adm-cf"><label>Code<input name="code" placeholder="PITSTOP10" required></label><label>Discount %<input name="percent" type="number" value="10" min="1" max="90"></label><label>Min Order (₹)<input name="minOrder" type="number" placeholder="0" min="0"></label><label>Expiry<input name="expiresAt" type="date"></label><button class="btn">Add code</button></form></div>`
          + (d.coupons.map(c => `<div class="adm-card"><div class="adm-card-main"><b>${esc(c.code)}</b> · ${c.percent}% off<div class="muted" style="font-size:13px">${c.minOrder ? 'Min ' + inr(c.minOrder) + ' · ' : ''}${c.expiresAt ? 'Exp ' + new Date(c.expiresAt).toLocaleDateString('en-IN') + ' · ' : ''}Used ${c.usedCount || 0} times</div></div><div class="adm-card-actions"><button type="button" class="btn o" style="padding:6px 12px;font-size:13px;border-color:#522;color:#ff6b6b" onclick="A.delc('${c._id}')">Delete</button></div></div>`).join('') || '<p class="muted">No coupons yet.</p>');
        document.getElementById('cf').onsubmit = async ev => { ev.preventDefault(); await api('/admin/coupons', 'POST', Object.fromEntries(new FormData(ev.target))).catch(x => alert(x.message)); route(); };
      } else if (tab === 'inquiries') {
        body.innerHTML = (d.inquiries || []).map(q => `<div class="adm-card"><div class="adm-card-main"><b>${esc(q.name)}</b> <span class="muted">(${esc(q.email)})</span><div>${esc(q.message)}</div></div><span class="muted" style="font-size:12px">${new Date(q.createdAt).toLocaleDateString('en-IN')}</span></div>`).join('') || '<p class="muted">No inquiries yet.</p>';
      } else if (tab === 'customers') {
        body.innerHTML = d.customers.map(c => `<div class="adm-card"><div class="adm-card-main"><b>${esc(c.name)}</b><div class="muted" style="font-size:13px">${esc(c.email)}</div></div><span class="muted" style="font-size:12px">${c.createdAt ? new Date(c.createdAt).toLocaleDateString('en-IN') : ''}</span></div>`).join('') || '<p class="muted">No customers yet.</p>';
      }
    },
    info: async pg => {
      if (pg === 'privacy') {
        app.innerHTML = `<article style="max-width:740px;line-height:1.7">
<h1>Privacy Policy</h1>
<p><strong>Last Updated: 2 December 2026</strong></p>
<p>At <strong>Pit Stop</strong>, your privacy matters to us. We are committed to handling your personal information responsibly and maintaining appropriate safeguards when you browse our website, create an account, or purchase products from us.</p>
<p>This Privacy Policy explains what information we collect, how we use it, when it may be shared, and the choices available to you when using our website and services.</p>
<p>By accessing or using our website, you acknowledge that you have read this Privacy Policy. Where consent is legally required, we will request it separately and provide an appropriate way to withdraw it.</p>
<h2>1. Information We Collect</h2>
<p>We may collect certain information to operate our website, process orders, and provide a better shopping experience.</p>
<p><strong>Personal Information</strong></p>
<ul><li>Full name.</li><li>Email address.</li><li>Mobile number.</li><li>Billing and shipping address.</li><li>Account login information.</li></ul>
<p><strong>Order Information</strong></p>
<ul><li>Products purchased.</li><li>Order history and transaction references.</li><li>Delivery preferences.</li><li>Payment status and order-related information.</li></ul>
<p><strong>Technical Information</strong></p>
<ul><li>IP address.</li><li>Browser type and device information.</li><li>Operating system.</li><li>Website usage and interaction data.</li><li>Cookies and similar technologies.</li></ul>
<p>We collect only information reasonably necessary for the purposes described in this policy.</p>
<h2>2. How We Use Your Information</h2>
<p>The information collected may be used to:</p>
<ul><li>Create and manage customer accounts.</li><li>Process and confirm purchases.</li><li>Arrange shipping and delivery.</li><li>Provide order updates and customer support.</li><li>Manage returns, refunds, and cancellations.</li><li>Maintain website functionality and security.</li><li>Prevent fraudulent transactions and unauthorized activities.</li><li>Improve our products, services, and shopping experience.</li><li>Comply with applicable legal and regulatory requirements.</li></ul>
<p>We do not use personal information for unrelated purposes without an appropriate lawful basis.</p>
<h2>3. Payment Information</h2>
<p>Payments made through our website may be processed by independent third-party payment service providers.</p>
<p>We do not intend to collect or directly store complete debit card numbers, credit card numbers, CVV codes, UPI PINs, banking passwords, or other sensitive payment authentication credentials on our servers.</p>
<p>Payment processing, authentication, and transaction security are handled by the relevant payment provider according to its own policies and security procedures.</p>
<p>We may receive limited transaction information, such as payment status, transaction reference, payment method, and order confirmation details, to manage purchases and resolve payment-related issues.</p>
<h2>4. Sharing of Information</h2>
<p>We do not sell or rent customers' personal information to third parties for their independent marketing purposes.</p>
<p>However, certain information may be shared with trusted service providers when necessary to operate our business, including:</p>
<ul><li><strong>Payment providers:</strong> To securely process transactions.</li><li><strong>Delivery partners:</strong> To ship and deliver purchased products.</li><li><strong>Technology providers:</strong> For website hosting, cloud storage, database management, and technical maintenance.</li><li><strong>Communication services:</strong> To send order confirmations, delivery updates, and customer support messages.</li><li><strong>Legal authorities:</strong> Where disclosure is required by applicable law, regulation, or a valid legal request.</li></ul>
<p>Such sharing is limited to information reasonably necessary for the relevant service or legal purpose.</p>
<p>Third-party providers operate under their own applicable terms, privacy policies, and security practices.</p>
<h2>5. Cookies and Tracking Technologies</h2>
<p>Our website may use cookies and similar technologies to:</p>
<ul><li>Maintain login sessions.</li><li>Remember shopping cart contents.</li><li>Improve website performance.</li><li>Understand website traffic and usage.</li><li>Remember user preferences.</li></ul>
<p>Some cookies may be provided by third-party services integrated into our website.</p>
<p>You can manage or disable cookies through your browser settings. However, disabling certain cookies may affect website features, including account access, shopping cart functionality, or checkout.</p>
<p>Where required, we will obtain consent before using non-essential cookies or similar tracking technologies.</p>
<h2>6. Data Security</h2>
<p>We take reasonable technical and organisational measures to protect personal information against unauthorized access, alteration, disclosure, loss, or misuse.</p>
<p>These measures may include:</p>
<ul><li>Secure website connections (HTTPS).</li><li>Access restrictions and authentication controls.</li><li>Password hashing and secure account management.</li><li>Appropriate database security measures.</li><li>Monitoring for suspicious activities.</li><li>Security practices for integrated third-party services.</li></ul>
<p>While we take reasonable steps to safeguard information, no website, electronic transmission, or storage system can be guaranteed to be completely secure.</p>
<p>Accordingly, we cannot guarantee absolute security against every possible cyber threat, unauthorized activity, or technical failure.</p>
<p>In the event of a personal data breach, we will take appropriate steps in accordance with applicable legal requirements.</p>
<h2>7. Data Retention</h2>
<p>We retain personal information only for as long as reasonably necessary to fulfil the purposes described in this policy, including order processing, customer support, accounting, dispute resolution, fraud prevention, and legal compliance.</p>
<p>When information is no longer required, we will take reasonable steps to delete it or otherwise handle it in accordance with applicable legal requirements.</p>
<p>Certain transaction and business records may need to be retained for statutory or regulatory purposes even after an account is closed.</p>
<h2>8. Third-Party Websites and Services</h2>
<p>Our website may contain links, integrations, or services provided by third parties.</p>
<p>These may include payment gateways, delivery services, social media platforms, analytics providers, and external websites.</p>
<p>We do not control the privacy practices, content, security, or policies of independent third-party services.</p>
<p>Customers are encouraged to review the applicable privacy policies and terms of those services before providing information or interacting with them.</p>
<h2>9. Your Privacy Rights</h2>
<p>Subject to applicable laws, you may have the right to:</p>
<ul><li>Request access to personal information associated with your account.</li><li>Request correction or updating of inaccurate information.</li><li>Request deletion of personal information where legally permissible.</li><li>Withdraw consent where processing is based on consent.</li><li>Raise concerns regarding the use of your personal information.</li><li>Submit a privacy-related grievance through our contact channels.</li></ul>
<p>Certain information may be retained where necessary to comply with legal obligations, complete transactions, resolve disputes, or establish and defend legal claims.</p>
<p>We may need to verify your identity before processing certain requests.</p>
<h2>10. Account Responsibility</h2>
<p>Customers are responsible for maintaining the confidentiality of their account credentials and for activities conducted through their accounts.</p>
<p>Please notify us promptly if you suspect unauthorized access to your account.</p>
<p>We recommend using a strong, unique password and avoiding sharing account credentials with others.</p>
<p>We are not responsible for losses arising solely from a customer's failure to take reasonable precautions to protect their account credentials, except where applicable law provides otherwise.</p>
<h2>11. Children's Privacy</h2>
<p>Our website is intended for general customers and collectors.</p>
<p>We do not knowingly seek to collect personal information from children in circumstances where parental consent or other legal requirements apply.</p>
<p>Where we become aware that personal information has been collected in violation of applicable children's privacy requirements, we will take appropriate steps to address the issue.</p>
<h2>12. Changes to This Privacy Policy</h2>
<p>We reserve the right to update or modify this Privacy Policy from time to time to reflect changes in our services, technology, business practices, or applicable legal requirements.</p>
<p>Any updated version will be published on this page along with its revised effective date.</p>
<p>We encourage customers to review this page periodically to remain informed about how their information is handled.</p>
<p>Where required by law, we will provide additional notice or obtain consent before implementing relevant changes.</p>
<h2>13. Limitation of Responsibility</h2>
<p>We take reasonable measures to protect personal information and work with service providers that support our website operations.</p>
<p>However, we are not responsible for the independent privacy practices, security incidents, service interruptions, or actions of third-party platforms beyond our reasonable control.</p>
<p>Nothing in this policy excludes or limits any responsibility or liability that cannot legally be excluded or limited under applicable law.</p>
<h2>14. Contact and Privacy Grievances</h2>
<p>For questions, concerns, requests, or complaints regarding this Privacy Policy or the handling of your personal information, you may contact us through the details below.</p>
<p><strong>Brand / Business Name:</strong> Pit Stop<br>
<strong>Email:</strong> pitstop.contacts@gmail.com<br>
<strong>Contact Number:</strong> +91 91484 85944<br>
<strong>Business Address:</strong> 4 178/2, Nekraje House, Jalsoor, Sullia, Dakshina Kannada, Karnataka - 574239, India<br>
<strong>Grievance Contact:</strong> Pit Stop Support<br>
<strong>Support Hours:</strong> Monday to Saturday, 10:00 AM – 6:00 PM IST</p>
<p>We will review and respond to privacy-related requests within the timelines prescribed by applicable law.</p>
<hr style="border:0;border-top:1px solid #eee;margin:32px 0">
<p><strong>Your trust matters. Your collection matters. Your privacy matters.</strong></p>
<p>Thank you for choosing Pit Stop. We appreciate being part of your collecting journey.</p>
</article>`;
        return;
      }
      if (pg === 'terms') {
        app.innerHTML = `<article style="max-width:740px;line-height:1.7">
<h1>Terms &amp; Conditions</h1>
<p><strong>Last Updated: 2 December 2026</strong></p>
<p>Welcome to <strong>Pit Stop</strong>. These Terms &amp; Conditions govern your access to and use of our website, services, and online shopping facilities.</p>
<p>By visiting our website, creating an account, or placing an order, you agree to comply with these Terms &amp; Conditions. If you do not agree with any part of these terms, please discontinue using our website.</p>
<h2>1. General Information</h2>
<p>This website is operated by <strong>Pit Stop</strong>, referred to throughout these terms as "we", "us", or "our".</p>
<p>We offer miniature cars, die-cast models, automotive scale models, and related products through our online store.</p>
<p>These terms apply to all visitors, registered customers, and individuals purchasing products through our website.</p>
<p>We reserve the right to update these terms when necessary to reflect changes in our business, services, or applicable legal requirements.</p>
<h2>2. Eligibility and Account Registration</h2>
<p>By using our website, you confirm that you are legally capable of entering into a binding agreement under applicable law.</p>
<p>To access certain features, you may be required to create an account and provide accurate information, including your name, email address, contact number, and delivery address.</p>
<p>You agree to:</p>
<ul><li>Provide accurate and up-to-date information.</li><li>Maintain the confidentiality of your login credentials.</li><li>Avoid sharing your account with unauthorized individuals.</li><li>Notify us if you become aware of unauthorized account activity.</li></ul>
<p>We reserve the right to suspend or restrict accounts involved in fraudulent activity, misuse, impersonation, or violations of these terms, subject to applicable law.</p>
<h2>3. Products and Descriptions</h2>
<p>We make reasonable efforts to ensure that product descriptions, images, specifications, prices, and availability displayed on our website are accurate.</p>
<p>However, customers should note that:</p>
<ul><li>Actual product colours may vary slightly depending on screen settings and lighting.</li><li>Product images may contain illustrative elements or presentation arrangements.</li><li>Packaging, accessories, and minor design details may vary depending on the manufacturer or production batch.</li><li>Product specifications, including scale, dimensions, materials, and features, are subject to the manufacturer's information.</li></ul>
<p>We do not intentionally misrepresent product characteristics. If a product materially differs from its advertised description, applicable return and refund rights will apply.</p>
<h2>4. Pricing and Payments</h2>
<p>All product prices will be displayed in Indian Rupees (INR), unless otherwise specified.</p>
<p>Prices may change from time to time. However, the applicable price for an order will be the price displayed and accepted at checkout, subject to correction of genuine pricing or technical errors before order acceptance.</p>
<p>Payments may be processed through authorized third-party payment gateways.</p>
<p>By placing an order, you confirm that:</p>
<ul><li>You are authorized to use the selected payment method.</li><li>The payment information provided is accurate.</li><li>You authorize the payment for the displayed order amount.</li></ul>
<p>We do not intentionally store complete payment card credentials or banking authentication information on our servers.</p>
<p>An order is not considered confirmed merely because a payment has been initiated. Confirmation is subject to successful payment verification and order acceptance.</p>
<p>In the event of a duplicate payment, failed transaction, or payment discrepancy, customers may contact our support team for assistance.</p>
<h2>5. Order Placement and Acceptance</h2>
<p>Customers can place orders by selecting products, adding them to the shopping cart, and completing the checkout process.</p>
<p>After an order is placed, an acknowledgement may be sent to the registered email address or mobile number.</p>
<p>This acknowledgement does not necessarily constitute final acceptance of the order.</p>
<p>We reserve the right to decline or cancel an order in circumstances such as:</p>
<ul><li>Product unavailability.</li><li>Suspected fraudulent or unauthorized transactions.</li><li>Incorrect product pricing caused by a genuine technical or system error.</li><li>Incomplete or inaccurate delivery information.</li><li>Payment verification failures.</li><li>Other legitimate operational or legal reasons.</li></ul>
<p>If an order is cancelled after payment has been received, the applicable refund will be processed through the original payment method or another legally permissible method.</p>
<p>We will communicate relevant order changes or cancellations to the customer.</p>
<h2>6. Shipping and Delivery</h2>
<p>We aim to process and dispatch orders within the estimated timeframes displayed on our website.</p>
<p>Delivery timelines are estimates and may vary due to:</p>
<ul><li>Courier and logistics operations.</li><li>Public holidays and regional restrictions.</li><li>Weather conditions or transportation disruptions.</li><li>Incorrect or incomplete delivery details.</li><li>Other circumstances beyond our reasonable control.</li></ul>
<p>Customers are responsible for providing accurate shipping information and ensuring that someone is available to receive the delivery.</p>
<p>Once an order has been dispatched, tracking information may be provided where available.</p>
<p>If a shipment is delayed, damaged, lost, or incorrectly delivered, customers should contact our support team so that the matter can be investigated and addressed in accordance with applicable law and our shipping policy.</p>
<h2>7. Cancellations, Returns and Refunds</h2>
<p>We understand that customers may occasionally need to cancel an order or request a return.</p>
<p>All cancellation, return, replacement, and refund requests are governed by our separate <strong>Return &amp; Refund Policy</strong>.</p>
<p>Customers are encouraged to review that policy before completing a purchase.</p>
<p>Products that are defective, damaged, incorrect, counterfeit, materially misrepresented, or otherwise eligible for return under applicable law will be handled in accordance with the applicable legal requirements.</p>
<p>For eligible returns, we may request reasonable supporting information, such as order details, photographs, or an unboxing video where relevant to investigating the issue.</p>
<p>Nothing in these terms removes or restricts any consumer rights available under applicable law.</p>
<h2>8. Product Warranty and Manufacturer Information</h2>
<p>Products sold through our website may be manufactured by independent brands and manufacturers.</p>
<p>Any manufacturer warranty or guarantee will apply according to the terms provided by the relevant manufacturer.</p>
<p>Unless expressly stated on a product page, we do not independently provide additional manufacturer warranties.</p>
<p>This section does not exclude our obligations regarding defective, misrepresented, or non-conforming products under applicable law.</p>
<p>Customers should review individual product descriptions for warranty information before purchasing.</p>
<h2>9. Scale Models and Limited Editions</h2>
<p>Certain products may be classified as limited editions, exclusive releases, or special-edition models.</p>
<p>Availability of such products may be restricted by manufacturer production quantities or supplier availability.</p>
<p>We do not guarantee future availability or continued production of any particular limited-edition model.</p>
<p>Where a product is described as limited edition, rare, or exclusive, such descriptions will be based on the information reasonably available to us.</p>
<p>Customers are encouraged to verify product details, scale, condition, and specifications before placing an order.</p>
<h2>10. User Conduct and Prohibited Activities</h2>
<p>Customers agree not to:</p>
<ul><li>Use the website for unlawful purposes.</li><li>Submit false orders or fraudulent payment information.</li><li>Attempt unauthorized access to website systems or customer accounts.</li><li>Interfere with website functionality or security.</li><li>Distribute malicious software or harmful content.</li><li>Copy, reproduce, or misuse website content without authorization.</li><li>Use the website to conduct fraudulent or misleading activities.</li></ul>
<p>We may take appropriate action, including restricting access or reporting suspected unlawful activity to relevant authorities, where justified and permitted by law.</p>
<h2>11. Intellectual Property</h2>
<p>All website content, including text, graphics, logos, layouts, photographs, illustrations, designs, and original branding, belongs to Pit Stop or its respective licensors, unless otherwise stated.</p>
<p>Unauthorized reproduction, distribution, modification, or commercial use of such material is prohibited without prior written permission.</p>
<p>Third-party trademarks, product names, manufacturer logos, and brand references remain the property of their respective owners and are used for product identification and descriptive purposes.</p>
<h2>12. Third-Party Services and Links</h2>
<p>Our website may integrate third-party services, including payment gateways, shipping providers, analytics tools, and external websites.</p>
<p>These services may operate under separate terms, privacy policies, and service conditions.</p>
<p>We are not responsible for the independent operations, availability, or policies of third-party platforms beyond our reasonable control.</p>
<p>Customers are encouraged to review the applicable terms of third-party services before using them.</p>
<h2>13. Limitation of Liability</h2>
<p>We make reasonable efforts to maintain the availability, accuracy, and security of our website.</p>
<p>However, uninterrupted or error-free operation cannot be guaranteed at all times due to maintenance, technical issues, connectivity problems, or circumstances beyond our reasonable control.</p>
<p>To the extent permitted by applicable law, we will not be responsible for indirect or consequential losses arising solely from temporary website interruptions, third-party service failures, or circumstances beyond our reasonable control.</p>
<p>Nothing in these terms excludes or limits liability for fraud, wilful misconduct, obligations that cannot legally be excluded, or consumer rights and remedies available under applicable law.</p>
<h2>14. Force Majeure</h2>
<p>We shall not be considered in breach of these terms for delays or failures caused by circumstances beyond our reasonable control.</p>
<p>Such circumstances may include natural disasters, severe weather, government restrictions, strikes, transportation disruptions, widespread network failures, public emergencies, or other unforeseen events.</p>
<p>We will take reasonable steps to minimize the impact of such events and communicate significant disruptions where appropriate.</p>
<h2>15. Privacy and Personal Information</h2>
<p>Your use of our website is also governed by our <a href="#/info/privacy"><strong>Privacy Policy</strong></a>, which explains how personal information is collected, processed, stored, and shared.</p>
<p>By using our services, you acknowledge that your information will be handled in accordance with that policy and applicable data protection laws.</p>
<h2>16. Modifications to These Terms</h2>
<p>We reserve the right to revise, update, or modify these Terms &amp; Conditions when necessary.</p>
<p>Updated terms will be published on this page with the revised effective date.</p>
<p>Your continued use of the website after updated terms become effective will be subject to the revised terms, to the extent permitted by applicable law.</p>
<p>Where legally required, we will provide appropriate notice or obtain consent.</p>
<h2>17. Governing Law and Jurisdiction</h2>
<p>These Terms &amp; Conditions shall be governed by the laws of India.</p>
<p>Subject to applicable consumer protection laws and the jurisdiction of competent consumer dispute redressal authorities, disputes arising from the use of our website shall be subject to the jurisdiction of the competent courts in <strong>[CITY, STATE, INDIA]</strong>.</p>
<p>Nothing in this section prevents customers from exercising statutory rights or approaching consumer dispute redressal authorities where legally entitled to do so.</p>
<h2>18. Customer Support and Grievance Redressal</h2>
<p>We are committed to addressing customer questions, concerns, and complaints in a fair and timely manner.</p>
<p>For assistance relating to orders, payments, shipping, cancellations, returns, or these terms, please contact us using the details below.</p>
<p><strong>Business Name:</strong> Pit Stop<br>
<strong>Email:</strong> pitstop.contacts@gmail.com<br>
<strong>Contact Number:</strong> +91 91484 85944<br>
<strong>Business Address:</strong> 4 178/2, Nekraje House, Jalsoor, Sullia, Dakshina Kannada, Karnataka - 574239, India<br>
<strong>Grievance Officer:</strong> Pit Stop Support<br>
<strong>Grievance Email:</strong> pitstop.contacts@gmail.com<br>
<strong>Support Hours:</strong> Monday to Saturday, 10:00 AM – 6:00 PM IST</p>
<p>We will acknowledge consumer complaints within 48 hours and endeavour to resolve them within the applicable statutory timeframe, including the one-month period prescribed under the applicable E-Commerce Rules.</p>
<hr style="border:0;border-top:1px solid #eee;margin:32px 0">
<p><strong>THANK YOU FOR SHOPPING WITH PIT STOP.</strong></p>
<p>We appreciate your trust and look forward to being part of your collecting journey.</p>
</article>`;
        return;
      }
      if (pg === 'faq') {
        app.innerHTML = `<article style="max-width:740px;line-height:1.7">
<h1>Frequently Asked Questions</h1>
<h2>01. General Questions</h2>
<p><strong>What is Pit Stop?</strong><br>Pit Stop is an online destination for miniature car enthusiasts and collectors. We bring together a curated selection of die-cast models, miniature vehicles, automotive legends, and special editions.</p>
<p><strong>Are these real cars or miniature models?</strong><br>All products listed in our store are miniature models or scale replicas unless explicitly mentioned otherwise. Product descriptions specify the scale, dimensions, materials, and other relevant details.</p>
<p><strong>Who are your products suitable for?</strong><br>Our collection is intended for automotive enthusiasts, hobbyists, and collectors. Please check the age recommendations and manufacturer safety information before purchasing products for children.</p>
<p><strong>Do you sell original branded miniature cars?</strong><br>We aim to source products from genuine manufacturers and authorized or reliable suppliers. Brand and manufacturer details are provided wherever available.</p>
<h2>02. Products &amp; Collections</h2>
<p><strong>What does 1:18, 1:24, 1:43, or 1:64 scale mean?</strong><br>Scale represents the size of a miniature model compared with its real-life vehicle. For example, a 1:64 model is approximately 64 times smaller than the actual car.</p>
<p><strong>Are all models made of metal?</strong><br>Not necessarily. Materials vary by manufacturer and model. Products may include die-cast metal, plastic components, and other materials. Please refer to individual product descriptions.</p>
<p><strong>Do the miniature cars have opening doors, bonnets, or working features?</strong><br>Features vary depending on the model. Some models include opening doors, detailed interiors, steering, or other interactive features. Available features are mentioned in the product specifications.</p>
<p><strong>Will the product look exactly like the website images?</strong><br>We make reasonable efforts to display accurate product images. Slight variations in colour, packaging, or minor details may occur due to lighting, display settings, or manufacturer production variations.</p>
<p><strong>Will limited-edition models be restocked?</strong><br>Restocking depends on manufacturer and supplier availability. Limited-edition products may not be available again once sold out.</p>
<h2>03. Orders &amp; Payments</h2>
<p><strong>How can I place an order?</strong><br>Browse the collection, select your preferred model, add it to your cart, and proceed to checkout. Enter your delivery information and complete the payment process to submit your order.</p>
<p><strong>Which payment methods are accepted?</strong><br>Available payment options will be displayed during checkout. Depending on the payment gateway configuration, these may include UPI, debit cards, credit cards, and net banking.</p>
<p><strong>Is online payment secure?</strong><br>Payments are processed through integrated third-party payment providers. We do not intend to store complete card details, CVV codes, UPI PINs, or banking passwords on our servers.</p>
<p><strong>Will I receive an order confirmation?</strong><br>Yes. Once your order is successfully placed and verified, an order confirmation will be sent through the contact details provided during checkout.</p>
<p><strong>Can I modify or cancel my order?</strong><br>Cancellation or modification requests may be submitted through our customer support channels. Requests are subject to order processing and dispatch status and our Cancellation Policy.</p>
<p><strong>What if my payment is deducted but the order is not confirmed?</strong><br>In case of a payment discrepancy, please contact our support team with your transaction reference and relevant order details. We will investigate the issue and assist with the applicable refund or order confirmation process.</p>
<h2>04. Shipping &amp; Delivery</h2>
<p><strong>Where do you deliver?</strong><br>We deliver to serviceable locations within India. Delivery availability can be checked using the address or PIN code during checkout.</p>
<p><strong>How long does delivery take?</strong><br>Estimated delivery timelines are displayed during checkout or in your order confirmation. Actual delivery times may vary depending on the destination, courier operations, and unforeseen circumstances.</p>
<p><strong>How can I track my order?</strong><br>Once your order is dispatched, tracking details will be shared where available. You can also check your order status through your account.</p>
<p><strong>What if my package arrives damaged?</strong><br>Please contact our support team as soon as possible with your order details and clear photographs of the damaged packaging and product. We will review the issue and assist in accordance with our Return &amp; Refund Policy and applicable consumer laws.</p>
<p><strong>What happens if I am unavailable during delivery?</strong><br>The courier partner may attempt redelivery or follow its standard delivery procedure. Please ensure that your shipping address and contact number are accurate.</p>
<h2>05. Returns &amp; Refunds</h2>
<p><strong>Can I return a product?</strong><br>Eligible products may be returned in accordance with our Return &amp; Refund Policy. Please review the policy for eligibility, conditions, and timelines.</p>
<p><strong>Can I return a product if I simply change my mind?</strong><br>Change-of-mind returns are subject to the applicable return policy and any stated product-specific conditions. This does not affect statutory consumer rights.</p>
<p><strong>How long does a refund take?</strong><br>Once an eligible refund is approved, it will be initiated through the applicable payment method. The time taken for the amount to reflect depends on the payment provider and banking institution.</p>
<p><strong>What if I receive the wrong product?</strong><br>Please contact our support team with your order information and supporting photographs. We will investigate and arrange an appropriate resolution.</p>
<h2>06. Account &amp; Support</h2>
<p><strong>Do I need an account to purchase?</strong><br>If guest checkout is available, you can place an order without registering. Creating an account may provide additional features such as order history, saved addresses, and wishlist management.</p>
<p><strong>I forgot my password. What should I do?</strong><br>Use the <a href="#/forgot">Forgot Password</a> option on the login page and follow the instructions to reset your password.</p>
<p><strong>How can I delete my account?</strong><br>You can submit an account deletion request through our customer support email. Certain transaction records may be retained where required by applicable law.</p>
<p><strong>How can I contact customer support?</strong><br>You can reach us through our official support email or contact details listed on the <a href="#/info/contact">Contact Us</a> page.</p>
<h2>07. Collector's Corner</h2>
<p><strong>Are miniature cars suitable for children?</strong><br>Some models are designed primarily for display and may contain small parts. Always check the manufacturer's recommended age and safety information before purchasing.</p>
<p><strong>How should I maintain my collection?</strong><br>Keep your models away from excessive dust, moisture, direct sunlight, and extreme temperatures. Use a soft microfiber cloth for gentle cleaning and consider display cases to protect your display models.</p>
<p><strong>Do you offer gift purchases?</strong><br>Gift options may be available depending on the product and checkout configuration. Please check the individual product page or contact our team for assistance.</p>
<p><strong>Can I suggest a model for your collection?</strong><br>Absolutely. We welcome suggestions from collectors and enthusiasts. Share your preferred make, model, and scale through our contact channels.</p>
<hr style="border:0;border-top:1px solid #eee;margin:32px 0">
<p><strong>Still have questions?</strong></p>
<p>We are always happy to help you find the right addition to your collection.</p>
<p>Contact us at: <a href="mailto:pitstop.contacts@gmail.com">pitstop.contacts@gmail.com</a></p>
<p><strong>Pit Stop</strong> — Small Scale. Serious Passion.</p>
</article>`;
        return;
      }
      if (pg === 'shipping') {
        app.innerHTML = `<article style="max-width:740px;line-height:1.7">
<h1>Shipping &amp; Delivery Policy</h1>
<p><strong>Last Updated: 2 December 2026</strong></p>
<p>At <strong>Pit Stop</strong>, we want every model to reach its new home safely. We work with reliable shipping and logistics partners to ensure your miniature cars and scale models are packed, dispatched, and delivered with care.</p>
<p>This Shipping &amp; Delivery Policy explains how orders are processed, shipped, tracked, and delivered.</p>
<h2>1. Shipping Locations</h2>
<p>We currently offer delivery across serviceable locations within India.</p>
<p>Delivery availability depends on the PIN code and courier service coverage.</p>
<p>Customers can check whether their location is serviceable during checkout. We may expand our delivery coverage as our logistics network grows.</p>
<h2>2. Order Processing</h2>
<p>Orders are processed after successful order placement and payment verification.</p>
<p>Our standard order processing time is approximately <strong>1–3 business days</strong>, excluding Sundays and public holidays.</p>
<p>Please note:</p>
<ul><li>Orders are processed during regular business days.</li><li>Processing may take longer during holidays, promotional events, or periods of high order volume.</li><li>Orders requiring additional verification may experience processing delays.</li><li>Customers will receive an order confirmation once their order has been successfully accepted.</li></ul>
<p>The estimated processing time does not include the shipping and transit period.</p>
<h2>3. Shipping &amp; Delivery Timelines</h2>
<p>Estimated delivery timelines depend on the destination and courier service.</p>
<p>Our indicative delivery estimates are:</p>
<ul><li><strong>Metro Cities:</strong> 3–6 business days.</li><li><strong>Other Cities and Towns:</strong> 4–8 business days.</li><li><strong>Remote Locations:</strong> 6–12 business days.</li></ul>
<p>These are estimates rather than guaranteed delivery dates. Actual delivery may vary due to courier operations, weather conditions, regional restrictions, public holidays, and other unforeseen circumstances.</p>
<p>The estimated delivery date or timeframe displayed during checkout or communicated with your order will take precedence for that particular order.</p>
<h2>4. Shipping Charges</h2>
<p>Applicable shipping charges, if any, will be displayed during checkout before payment confirmation.</p>
<p>Shipping charges may vary depending on:</p>
<ul><li>Delivery location.</li><li>Order weight and dimensions.</li><li>Courier service availability.</li><li>Promotional offers or shipping discounts.</li></ul>
<p>Any applicable shipping fee will be included in the final order total before the purchase is confirmed.</p>
<p>We may offer free shipping promotions from time to time, subject to the conditions displayed during the relevant promotion.</p>
<h2>5. Order Tracking</h2>
<p>Once your order has been dispatched, tracking information will be shared through your registered email address, mobile number, or customer account, where available.</p>
<p>You can use the provided tracking details to monitor your shipment.</p>
<p>Please allow some time for tracking information to become active after dispatch, as courier systems may take time to update shipment details.</p>
<h2>6. Packaging &amp; Product Handling</h2>
<p>We understand that scale models deserve careful handling.</p>
<p>We make reasonable efforts to ensure that products are packed appropriately before dispatch.</p>
<p>Packaging methods may vary depending on product size, manufacturer packaging, and shipping requirements.</p>
<p>Customers are encouraged to inspect their package upon delivery and contact our support team promptly if visible damage, missing items, or incorrect products are identified.</p>
<h2>7. Delayed or Undelivered Orders</h2>
<p>Although we aim to meet the estimated delivery timelines, delays may occasionally occur due to circumstances beyond our reasonable control.</p>
<p>These may include:</p>
<ul><li>Courier service disruptions.</li><li>Severe weather conditions.</li><li>Transportation delays.</li><li>Public holidays.</li><li>Incorrect or incomplete delivery information.</li><li>Remote-area delivery restrictions.</li><li>Other unforeseen logistical circumstances.</li></ul>
<p>If your order has not arrived within the communicated delivery timeframe, please contact our support team.</p>
<p>We will coordinate with the relevant shipping partner and take reasonable steps to investigate and resolve the issue.</p>
<p>Nothing in this section limits any rights or remedies available to customers under applicable consumer protection laws.</p>
<h2>8. Incorrect Delivery Information</h2>
<p>Customers are responsible for providing accurate and complete delivery details during checkout.</p>
<p>Please verify the following before confirming an order:</p>
<ul><li>Full name.</li><li>Contact number.</li><li>House or building number.</li><li>Street and locality.</li><li>City and state.</li><li>PIN code.</li></ul>
<p>We cannot guarantee successful delivery if incorrect or incomplete information is provided.</p>
<p>If you identify an error in your shipping details, contact us immediately. Address modifications may be possible only before the order is dispatched and subject to courier restrictions.</p>
<h2>9. Failed Delivery &amp; Returned Shipments</h2>
<p>If a delivery attempt fails due to the recipient being unavailable, incorrect contact details, or other delivery-related issues, the courier partner may attempt redelivery according to its operational procedures.</p>
<p>If a shipment is returned to us, we will contact the customer to determine the appropriate next steps.</p>
<p>Any additional shipping charges, where applicable, will be communicated to the customer in advance and handled in accordance with applicable law and our policies.</p>
<p>We will not use this provision to deny refunds or other remedies where required by applicable law.</p>
<h2>10. Damaged, Missing or Incorrect Items</h2>
<p>If you receive a damaged, defective, incomplete, or incorrect product, please contact us as soon as reasonably possible.</p>
<p>To help us investigate the issue, we may request:</p>
<ul><li>Order ID or purchase confirmation.</li><li>Photographs of the outer packaging.</li><li>Photographs of the affected product.</li><li>A brief description of the issue.</li><li>An unboxing video, if available.</li></ul>
<p>We will review the information and provide an appropriate resolution, including replacement, return, or refund where applicable under our Return &amp; Refund Policy and consumer protection laws.</p>
<p>The absence of an unboxing video alone will not automatically invalidate a legitimate consumer claim.</p>
<h2>11. Shipping Partners</h2>
<p>We may work with independent courier and logistics companies to fulfil deliveries.</p>
<p>Shipping partners are responsible for their respective transportation and delivery operations.</p>
<p>While we make reasonable efforts to work with reliable providers, delivery schedules and tracking updates may be affected by their operational conditions.</p>
<p>We will assist customers in following up on shipment-related concerns.</p>
<h2>12. Cancellations &amp; Refunds</h2>
<p>Orders may be eligible for cancellation depending on their processing and dispatch status.</p>
<p>Once an order has been dispatched, cancellation may no longer be possible through the standard cancellation process. Customers may instead request a return within 24 hours of delivery on unopened boxes.</p>
<p>Refunds for eligible cancellations, returns, and delivery-related issues will be processed in accordance with our Return &amp; Refund Policy and applicable laws.</p>
<p>Any applicable shipping fee treatment will be communicated in accordance with the relevant policy and legal requirements.</p>
<h2>13. Contact Us</h2>
<p>If you have questions regarding shipping, delivery, tracking, or a specific order, please contact our support team.</p>
<p><strong>Brand Name:</strong> Pit Stop<br>
<strong>Email:</strong> pitstop.contacts@gmail.com<br>
<strong>Contact Number:</strong> +91 91484 85944<br>
<strong>Business Address:</strong> 4 178/2, Nekraje House, Jalsoor, Sullia, Dakshina Kannada, Karnataka - 574239, India<br>
<strong>Support Hours:</strong> Monday to Saturday, 10:00 AM – 6:00 PM IST</p>
<p>We appreciate your patience and trust. Every model deserves a safe journey home.</p>
<p><strong>Pit Stop — Small Scale. Serious Passion.</strong></p>
</article>`;
        return;
      }
      if (pg === 'contact') {
        app.innerHTML = `<div class="info-article" style="max-width:620px;margin:0 auto;text-align:center"><h1>Contact Us</h1><p>Have a question about an order, shipping, or a model? Reach out to us using the details below or send us a message directly.</p><p><strong>Brand Name:</strong> Pit Stop<br><strong>Email:</strong> <a href="mailto:pitstop.contacts@gmail.com">pitstop.contacts@gmail.com</a><br><strong>Contact Number:</strong> <a href="tel:+919148485944">+91 91484 85944</a><br><strong>Business Address:</strong> 4 178/2, Nekraje House, Jalsoor, Sullia, Dakshina Kannada, Karnataka - 574239, India<br><strong>Support Hours:</strong> Monday to Saturday, 10:00 AM – 6:00 PM IST</p><div id="iqf-box" style="margin:28px auto 0;max-width:460px;text-align:left"></div></div>`;
        form('iqf', inp('name', 'Name', 'text', user ? user.name : '', 'required') + inp('email', 'Email', 'email', user ? user.email : '', 'required') + inp('message', 'Message', 'text', '', 'required'), 'Send message', async d => { await api('/inquiries', 'POST', d); document.getElementById('err').textContent = 'Message sent! We will get back to you soon.'; });
        const iqf = document.getElementById('iqf'); if (iqf) { document.getElementById('iqf-box').appendChild(iqf); iqf.style.margin = '0 auto'; const b = iqf.querySelector('.btn'); if (b) b.style.width = '100%'; }
        return;
      }
      app.innerHTML = `<div class="info-article"><h1 style="text-transform:capitalize">${esc(pg)}</h1><p style="font-size:18px;line-height:1.7">Page not found.</p></div>`;
    }
  };
  function initHero() {
    const el = document.getElementById('car'), sp = document.getElementById('space'), bg = document.getElementById('bg-collage');
    const heroBox = (w, h) => {
      const mob = w < 640;
      const fw = mob ? Math.min(320, w * 0.84) : Math.min(540, w * 0.48);
      const fh = h * (mob ? 0.14 : 0.16);
      const fx = (w - fw) / 2, fy = h * 0.58;
      return { mob, fw, fh, fx, fy };
    };
    const reduce = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    let seqStart = 0, bgDone = reduce;
    const easeOut = t => 1 - Math.pow(1 - Math.max(0, Math.min(1, t)), 3);
    let drawBg = () => {};
    if (bg && sp) {
      const ctx = bg.getContext('2d');
      drawBg = () => {
        const dpr = Math.min(window.devicePixelRatio || 1, 2), w = sp.clientWidth, h = sp.clientHeight;
        if (!w || !h) return;
        bg.width = w * dpr; bg.height = h * dpr;
        ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
        ctx.save();
        ctx.scale(w / 1672, h / 941);
        const l = ctx.createLinearGradient(0, 0, 1672, 941);
        l.addColorStop(0, '#d6cfc7'); l.addColorStop(0.45, '#eee9e3'); l.addColorStop(1, '#e6e0d9');
        ctx.fillStyle = l; ctx.fillRect(0, 0, 1672, 941);
        const f = ctx.createLinearGradient(0, 0, 0, 941);
        f.addColorStop(0.55, 'rgba(255,255,255,0)'); f.addColorStop(1, 'rgba(245,240,235,0.55)');
        ctx.fillStyle = f; ctx.fillRect(0, 0, 1672, 941);
        const s = ctx.createLinearGradient(900, 0, 300, 941);
        s.addColorStop(0, 'rgba(255,255,255,0.5)'); s.addColorStop(1, 'rgba(255,255,255,0)');
        ctx.fillStyle = s; ctx.beginPath(); ctx.moveTo(840, 0); ctx.lineTo(1500, 0); ctx.lineTo(700, 941); ctx.lineTo(0, 941); ctx.closePath(); ctx.fill();
        for (let i = 0; i < 3; i++) {
          const o = i * 190, v = ctx.createLinearGradient(0, 235, 0, 560);
          v.addColorStop(0, 'rgba(70,64,58,0.55)'); v.addColorStop(1, 'rgba(70,64,58,0)');
          ctx.fillStyle = v; ctx.beginPath(); ctx.moveTo(1290 + o, 235); ctx.lineTo(1420 + o, 235); ctx.lineTo(1090 + o, 600); ctx.lineTo(960 + o, 600); ctx.closePath(); ctx.fill();
        }
        const blob = (x, y, rx, ry, a) => {
          ctx.save(); ctx.translate(x, y); ctx.scale(1, ry / rx);
          const d = ctx.createRadialGradient(0, 0, 0, 0, 0, rx);
          d.addColorStop(0, 'rgba(18,16,15,' + a + ')'); d.addColorStop(1, 'rgba(18,16,15,0)');
          ctx.fillStyle = d; ctx.beginPath(); ctx.arc(0, 0, rx, 0, 7); ctx.fill(); ctx.restore();
        };
        blob(120, 900, 560, 300, 0.95); blob(560, 985, 520, 170, 0.7); blob(20, 690, 300, 60, 0.55);
        ctx.restore();
        bgDone = true;
      };
      window.addEventListener('resize', drawBg); drawBg();
    }
    const ready = () => {
      if (sp) sp.classList.remove('wait');
      if (!seqStart) {
        seqStart = performance.now();
        if (!bgDone) {
          (function animBg() {
            drawBg();
            if (!bgDone) requestAnimationFrame(animBg);
          })();
        } else drawBg();
      }
    };
    if (!window.THREE || !THREE.GLTFLoader || !el) return ready();
    const fb = setTimeout(ready, 4000);
    try {
      const low = isLowEnd(), mobInit = isMob();
      let baseDpr = Math.min(window.devicePixelRatio || 1, mobInit ? (low ? 1 : 1.35) : 2);
      const renderer = new THREE.WebGLRenderer({ canvas: el, antialias: mobInit ? !low : true, alpha: true, powerPreference: 'high-performance' });
      renderer.setPixelRatio(baseDpr);
      renderer.setClearColor(0x000000, 0);
      renderer.outputEncoding = THREE.sRGBEncoding;
      renderer.toneMapping = THREE.ACESFilmicToneMapping;
      renderer.toneMappingExposure = 0.95;
      const scene = new THREE.Scene(), camera = new THREE.PerspectiveCamera(38, 1, 0.1, 100);
      const envW = mobInit ? 256 : 512, envH = mobInit ? 128 : 256, es = envW / 512;
      const envC = document.createElement('canvas'); envC.width = envW; envC.height = envH;
      const eg = envC.getContext('2d');
      const egr = eg.createLinearGradient(0, 0, 0, envH);
      egr.addColorStop(0.0, '#101216'); egr.addColorStop(0.18, '#ffffff'); egr.addColorStop(0.28, '#22242c');
      egr.addColorStop(0.46, '#d8dde6'); egr.addColorStop(0.50, '#09090b'); egr.addColorStop(1.0, '#050507');
      eg.fillStyle = egr; eg.fillRect(0, 0, envW, envH);
      eg.save();
      eg.filter = `blur(${Math.round(7 * es)}px)`;
      eg.fillStyle = 'rgba(255,255,255,0.88)';
      eg.font = `italic 900 ${Math.round(74 * es)}px Archivo, sans-serif`;
      eg.textAlign = 'center'; eg.textBaseline = 'middle';
      eg.fillText('PITSTOP', 135 * es, 92 * es);
      eg.fillText('PITSTOP', 385 * es, 92 * es);
      eg.restore();
      eg.fillStyle = '#ffffff';
      eg.fillRect(40 * es, 24 * es, 140 * es, 22 * es); eg.fillRect(280 * es, 18 * es, 170 * es, 26 * es);
      const envTex = new THREE.CanvasTexture(envC);
      envTex.mapping = THREE.EquirectangularReflectionMapping;
      envTex.encoding = THREE.sRGBEncoding;
      const pmrem = new THREE.PMREMGenerator(renderer);
      const envRT = pmrem.fromEquirectangular(envTex);
      scene.environment = envRT.texture;
      envTex.dispose(); pmrem.dispose();
      camera.position.set(-0.25, 0.55, 3.6);
      camera.lookAt(0, -0.1, 0);
      const hemi = new THREE.HemisphereLight(0xffffff, 0x08080a, 0.35); scene.add(hemi);
      const k1 = new THREE.DirectionalLight(0xffffff, 0.75); k1.position.set(-6, 9, -4); scene.add(k1);
      const k2 = new THREE.DirectionalLight(0xdde8ff, 0.65); k2.position.set(6, 5, 4); scene.add(k2);
      const rim = new THREE.DirectionalLight(0xffffff, 0.85); rim.position.set(0, 3, -7); scene.add(rim);
      let baseCamX = -0.25, baseCamY = 0.55, lookX = 0, needDraw = true, lastHero = 0;
      const fitCar = () => {
        const box = el.parentElement; if (!box) return;
        const w = box.clientWidth, h = box.clientHeight; if (!w || !h) return;
        const aspect = w / h, mob = sp.clientWidth < 900;
        camera.fov = 38;
        lookX = 0;
        baseCamX = 0;
        baseCamY = mob ? 0.50 : 0.44;
        const dist = mob ? 4.0 / Math.max(Math.min(aspect, 1.0), 0.62) : (aspect < 1 ? 3.9 / Math.max(aspect, 0.7) : 3.7);
        camera.position.set(baseCamX, baseCamY, dist);
        camera.lookAt(lookX, -0.22, 0);
        renderer.setSize(w, h, false); camera.aspect = aspect; camera.updateProjectionMatrix();
        box.style.clipPath = 'none';
        needDraw = true;
      };
      window.addEventListener('resize', fitCar); fitCar();
      let pivot = null;
      loadCarGltf().then(gltf => {
        try {
          const m = gltf.scene.clone();
          m.traverse(o => {
            if (o.isMesh && o.material) {
              o.material = o.material.clone();
              o.material.envMap = scene.environment;
              o.material.envMapIntensity = 1.85;
              if (/PaintTNR/i.test(o.material.name || '')) {
                o.material.color.setHex(0x060608);
                o.material.metalness = 0.72;
                o.material.roughness = 0.12;
                if ('clearcoat' in o.material) { o.material.clearcoat = 1.0; o.material.clearcoatRoughness = 0.08; }
              }
              o.material.needsUpdate = true;
            }
          });
          const b = new THREE.Box3().setFromObject(m), sz = new THREE.Vector3(), ct = new THREE.Vector3();
          b.getSize(sz); b.getCenter(ct);
          const s = 1.62 / Math.max(sz.x, sz.y, sz.z || 1);
          m.scale.setScalar(s);
          m.position.set(-ct.x * s, -ct.y * s, -ct.z * s);
          pivot = new THREE.Group(); pivot.add(m);
          const minY = (b.min.y - ct.y) * s, turntR = Math.max(sz.x, sz.z) * s * 0.62, tSeg = mobInit ? 40 : 64;
          const turntable = new THREE.Mesh(
            new THREE.CylinderGeometry(turntR, turntR * 1.03, 0.055, tSeg),
            new THREE.MeshPhysicalMaterial({ color: 0x09090c, roughness: 0.16, metalness: 0.45, clearcoat: 1.0, clearcoatRoughness: 0.06, envMap: scene.environment, envMapIntensity: 0.85 })
          );
          turntable.position.set(0, minY - 0.0275, 0);
          pivot.add(turntable);
          const turntRim = new THREE.Mesh(
            new THREE.TorusGeometry(turntR, 0.008, 12, tSeg),
            new THREE.MeshStandardMaterial({ color: 0xd8dde6, roughness: 0.2, metalness: 0.85, envMap: scene.environment })
          );
          turntRim.rotation.x = Math.PI / 2;
          turntRim.position.set(0, minY, 0);
          pivot.add(turntRim);
          pivot.position.set(0, -0.52, 0.35);
          pivot.rotation.y = -0.85;
          scene.add(pivot);
          fitCar();
          renderer.render(scene, camera);
          requestAnimationFrame(() => { fitCar(); renderer.render(scene, camera); });
          clearTimeout(fb); setTimeout(ready, 250);
          let mx = 0, my = 0, tx = 0, ty = 0, baseB = null, baseG = null;
          const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));
          window.addEventListener('pointermove', e => {
            if (e.pointerType === 'touch') return;
            tx = e.clientX / window.innerWidth - 0.5; ty = e.clientY / window.innerHeight - 0.5;
          }, { passive: true });
          const onTilt = e => {
            if (e.gamma == null || e.beta == null) return;
            if (baseB === null) { baseB = e.beta; baseG = e.gamma; }
            tx = clamp((e.gamma - baseG) / 30, -1, 1) * 0.85;
            ty = clamp((e.beta - baseB) / 30, -1, 1) * 0.65;
          };
          const startTilt = () => window.addEventListener('deviceorientation', onTilt, { passive: true });
          if (typeof DeviceOrientationEvent !== 'undefined' && typeof DeviceOrientationEvent.requestPermission === 'function') {
            sp.addEventListener('touchstart', () => {
              DeviceOrientationEvent.requestPermission().then(r => { if (r === 'granted') startTilt(); }).catch(() => {});
            }, { once: true, passive: true });
          } else if ('DeviceOrientationEvent' in window) {
            startTilt();
          }
          let spin = -0.85, prevT = performance.now(), lastToneHero = 0, heroRaf = 0, heroVis = true;
          let minFrameMs = low ? 32 : 0, fpsSum = 0, fpsN = 0, slowWin = 0, fastWin = 0, curDpr = baseDpr;
          const isHeroActive = () => sp && sp.style.display !== 'none' && !document.hidden && (mobInit ? heroVis : window.scrollY < sp.offsetHeight);
          function loop(now) {
            heroRaf = 0;
            const dtRaw = (now - prevT) / 1000;
            const dt = Math.min(0.05, Math.max(0, dtRaw));
            prevT = now;
            if (isHeroActive()) {
              if (!reduce && pivot) {
                const cap = mobInit ? minFrameMs : (low ? 32 : 0);
                if (!cap || needDraw || now - lastHero >= cap) {
                  if (mobInit && dtRaw > 0 && dtRaw < 0.25) {
                    fpsSum += 1 / dtRaw; fpsN++;
                    if (fpsN >= 45) {
                      const avgFps = fpsSum / fpsN; fpsSum = 0; fpsN = 0;
                      if (avgFps < 28) {
                        slowWin++; fastWin = 0;
                        if (slowWin >= 2) {
                          const nextDpr = Math.max(1, +(baseDpr - 0.25).toFixed(2));
                          if (nextDpr < curDpr) { curDpr = nextDpr; renderer.setPixelRatio(curDpr); fitCar(); }
                          minFrameMs = 32;
                        }
                      } else if (avgFps > 48 && (curDpr < baseDpr || (!low && minFrameMs > 0))) {
                        fastWin++; slowWin = 0;
                        if (fastWin >= 3) {
                          curDpr = baseDpr; renderer.setPixelRatio(curDpr); fitCar();
                          minFrameMs = low ? 32 : 0; fastWin = 0;
                        }
                      } else { slowWin = 0; fastWin = 0; }
                    }
                  }
                  lastHero = now;
                  if (now - lastToneHero >= 100) {
                    lastToneHero = now;
                    const cs = getComputedStyle(sp);
                    const inkC = cs.getPropertyValue('--ink').trim();
                    const wallC = cs.getPropertyValue('--wall').trim();
                    if (inkC) { rim.color.setStyle(inkC); k2.color.setStyle(inkC); }
                    if (wallC) hemi.color.setStyle(wallC);
                  }
                  mx += (tx - mx) * 0.08; my += (ty - my) * 0.08;
                  spin = (spin + dt * 0.42) % (Math.PI * 2);
                  pivot.rotation.y = spin;
                  pivot.rotation.x = 0;
                  camera.position.x = baseCamX + mx * 0.14;
                  camera.position.y = baseCamY - my * 0.08;
                  camera.lookAt(lookX, -0.22, 0);
                  renderer.render(scene, camera);
                  needDraw = false;
                }
              } else if (needDraw) { renderer.render(scene, camera); needDraw = false; }
            } else if (mobInit) { return; }
            heroRaf = requestAnimationFrame(loop);
          }
          const wakeHero = () => {
            if (mobInit && !heroRaf && isHeroActive()) { prevT = performance.now(); heroRaf = requestAnimationFrame(loop); }
          };
          sp._resumeHero = wakeHero;
          if (mobInit) {
            if (window.IntersectionObserver) {
              new IntersectionObserver(es => { heroVis = es[0].isIntersecting; wakeHero(); }, { rootMargin: '80px' }).observe(sp);
            }
            document.addEventListener('visibilitychange', wakeHero);
          }
          heroRaf = requestAnimationFrame(loop);
        } catch (err) { console.error('3D setup error:', err); clearTimeout(fb); ready(); }
      }).catch(err => { console.error('3D load error:', err); clearTimeout(fb); ready(); });
    } catch (err) { console.error('WebGL error:', err); clearTimeout(fb); ready(); }
  }
  function renderGoogleBtn(tries = 0) {
    const cid = window.__G_CID, el = document.getElementById('g-btn');
    if (!cid || !el) return;
    if (!window.google || !google.accounts || !google.accounts.id) {
      if (tries < 25) setTimeout(() => renderGoogleBtn(tries + 1), 200);
      return;
    }
    google.accounts.id.initialize({
      client_id: cid,
      callback: async resp => {
        try {
          const r = await api('/auth/google', 'POST', { credential: resp.credential });
          localStorage.tok = r.token; await boot(); location.hash = '#/account';
        } catch (x) {
          const er = document.getElementById('err');
          if (er) er.textContent = x.message; else alert(x.message);
        }
      }
    });
    google.accounts.id.renderButton(el, { theme: 'outline', size: 'large', width: 280 });
  }
  let heroInit = false;
  const skeletonFor = v => {
    if (!v || v === 'home' || v === 'info' || v === 'login' || v === 'register') return '';
    if (v === 'shop' || v === 'rare') {
      return `<section class="bokeh-wrap full"><div class="bokeh-inner pg"><div class="sk sk-line lg" style="margin-bottom:18px"></div><div style="display:flex;gap:10px;max-width:420px;margin-bottom:20px"><div class="sk" style="height:42px;flex:1"></div><div class="sk" style="height:42px;width:64px"></div></div><div class="pg-tabs">${[68, 102, 106, 108, 108, 128, 134, 104, 136].map(w => `<div class="sk" style="height:34px;width:${w}px"></div>`).join('')}</div><div class="pg-grid">${Array(8).fill('<div class="pg-card" style="pointer-events:none"><div class="sk" style="aspect-ratio:1;margin-bottom:12px"></div><div class="sk sk-line md"></div><div class="sk sk-line sm"></div><div style="display:flex;justify-content:space-between;align-items:center;margin-top:12px"><div class="sk" style="height:20px;width:64px"></div><div class="sk" style="height:32px;width:96px"></div></div></div>').join('')}</div></div></section>`;
    }
    if (v === 'p') {
      return `<section class="bokeh-wrap full"><div class="bokeh-inner"><div class="sk" style="width:36px;height:28px;margin-bottom:20px"></div><div class="pd"><div class="sk" style="aspect-ratio:1;border-radius:6px"></div><div><div class="sk sk-line sm" style="width:32%"></div><div class="sk sk-line lg" style="width:85%;height:42px"></div><div class="sk sk-line sm" style="width:45%;margin-bottom:20px"></div><div class="sk sk-line lg" style="width:120px;height:30px"></div><div class="sk sk-line md"></div><div class="sk sk-line sm" style="margin-bottom:24px"></div><div style="display:flex;gap:12px"><div class="sk" style="height:42px;width:80px"></div><div class="sk" style="height:42px;width:140px"></div><div class="sk" style="height:42px;width:120px"></div></div></div></div></div></section>`;
    }
    if (v === 'account' || v === 'admin') {
      return `<div style="padding:24px 0"><div class="sk sk-line lg" style="margin-bottom:20px"></div><div style="display:grid;grid-template-columns:repeat(auto-fit,minmax(140px,1fr));gap:12px;margin-bottom:20px">${Array(4).fill('<div class="sk" style="height:74px;border-radius:10px"></div>').join('')}</div><div style="display:flex;gap:8px;flex-wrap:wrap;margin-bottom:20px">${[96, 88, 92, 96, 96].map(w => `<div class="sk" style="height:36px;width:${w}px;border-radius:8px"></div>`).join('')}</div>${Array(4).fill('<div class="sk" style="height:68px;border-radius:10px;margin-bottom:10px"></div>').join('')}</div>`;
    }
    return `<div style="padding:24px 0"><div class="sk sk-line lg" style="margin-bottom:20px"></div>${Array(3).fill('<div class="sk" style="height:82px;border-radius:10px;margin-bottom:12px"></div>').join('')}</div>`;
  };
  async function route() {
    const h = location.hash.slice(1) || '/', [path, qs] = h.split('?'), [, v = '', arg] = path.split('/'), q = new URLSearchParams(qs || '').get('q');
    const sp = document.getElementById('space');
    const showHero = v === '' || v === 'home';
    if (sp) { sp.style.display = showHero ? 'block' : 'none'; if (!showHero) sp.classList.remove('wait'); else { if (!heroInit) { heroInit = true; initHero(); } if (sp._resumeHero) sp._resumeHero(); window.dispatchEvent(new Event('resize')); } }
    try { const sk = skeletonFor(v); if (sk) app.innerHTML = sk; const a = arg && decodeURIComponent(arg); if (v === 'shop') await views.shop(a, q); else if (v === 'rare') await views.shop('Limited Editions'); else if (v === 'info') await views.info(a); else await (views[v === '' ? 'home' : v] || views.home)(a); } catch (e) { app.innerHTML = '<h1>Oops</h1><p class="err">' + esc(e.message) + '</p>'; }
    window.scrollTo(0, 0);
  }
  async function boot() { if (localStorage.tok) try { user = await api('/me'); } catch { delete localStorage.tok; user = null; } const cartNav = '<a href="#/cart" class="nav-ico" aria-label="Cart" title="Cart"><img src="/img/icon-cart.png" alt="Cart"><span class="nav-cc" id="cc">0</span></a>'; const userPop = user ? `<div class="nav-user"><a href="#/account" class="nav-ico" aria-label="Account"><img src="/img/icon-user.png" alt="Account"></a><div class="nav-pop"><b>${esc(user.name || 'Account')}</b><span>${esc(user.email)}</span>${user.address && user.address.phone ? `<span>${esc(user.address.phone)}</span>` : ''}</div></div>` : '<a href="#/login" class="nav-ico" aria-label="Log in" title="Log in"><img src="/img/icon-user.png" alt="Log in"></a>'; document.getElementById('who').innerHTML = (user && user.role === 'admin' ? '<a href="#/admin">Admin</a>' : '') + userPop + cartNav; save(); route(); }
  window.onhashchange = route; boot();
}
app.get('/', (q, s) => { s.set('Cache-Control', 'no-store'); s.type('html').send(PAGE.replace('__G_CID__', JSON.stringify(E.GOOGLE_CLIENT_ID || ''))); });
app.use((e, q, s, n) => { if (!e.status) console.error(e); s.status(e.status || 500).json({ error: e.status ? e.message : 'Server error' }); });
module.exports = app;
if (require.main === module) {
  connectDb().then(() => app.listen(E.PORT || 3000, () => console.log('Pit Stop on http://localhost:' + (E.PORT || 3000))));
}

