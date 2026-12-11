/* PIT STOP — minimalist die-cast store. Single file: Express API + MongoDB + Razorpay + storefront + admin.
   Setup:  npm i express mongoose bcryptjs jsonwebtoken razorpay
   Env:    MONGO_URI JWT_SECRET RAZORPAY_KEY_ID RAZORPAY_KEY_SECRET ADMIN_EMAIL ADMIN_PASSWORD (PORT optional)
   Run:    node pitstop.js   -> http://localhost:3000   (first start seeds products, coupon PITSTOP10 and the admin) */
const express = require('express'), mongoose = require('mongoose'), bcrypt = require('bcryptjs'), jwt = require('jsonwebtoken'), crypto = require('crypto'), Razorpay = require('razorpay');
const E = process.env, { Schema } = mongoose, ref = n => ({ type: Schema.Types.ObjectId, ref: n });
const User = mongoose.model('User', new Schema({ name: String, email: { type: String, unique: true, lowercase: true }, phone: String, password: String, role: { type: String, default: 'user' }, address: Object, wishlist: [ref('Product')], resetHash: String, resetExp: Date }, { timestamps: true }));
const Product = mongoose.model('Product', new Schema({ name: String, brand: String, category: String, scale: String, sku: String, material: String, ageRating: String, price: Number, stock: Number, limited: Boolean, isActive: { type: Boolean, default: true }, color: String, image: String, images: [String], description: String }, { timestamps: true }));
const Coupon = mongoose.model('Coupon', new Schema({ code: { type: String, unique: true, uppercase: true }, percent: Number, minOrder: { type: Number, default: 0 }, expiresAt: Date, maxUses: Number, usedCount: { type: Number, default: 0 }, active: { type: Boolean, default: true } }));
const Order = mongoose.model('Order', new Schema({ user: ref('User'), items: [{ product: ref('Product'), name: String, price: Number, qty: Number }], address: Object, subtotal: Number, discount: Number, shipping: Number, total: Number, coupon: String, status: { type: String, default: 'pending' }, courier: String, trackingId: String, trackingUrl: String, deliveredAt: Date, cancellationReason: String, rzp: String, payment: String, paid: { type: Boolean, default: false } }, { timestamps: true }));
const Review = mongoose.model('Review', new Schema({ product: ref('Product'), user: ref('User'), name: String, rating: Number, comment: String, verified: { type: Boolean, default: false } }, { timestamps: true }));
const ReturnReq = mongoose.model('ReturnReq', new Schema({ order: ref('Order'), user: ref('User'), reason: String, details: String, status: { type: String, default: 'requested' } }, { timestamps: true }));
const Inquiry = mongoose.model('Inquiry', new Schema({ name: String, email: String, message: String, status: { type: String, default: 'open' } }, { timestamps: true }));

const app = express(); app.use(express.json({ limit: '200kb' })); app.use('/img', express.static(__dirname + '/public/img'));
let dbReady;
function connectDb() {
  if (!E.JWT_SECRET || !E.MONGO_URI) throw new Error('Set MONGO_URI and JWT_SECRET');
  if (!dbReady) {
    dbReady = mongoose.connect(E.MONGO_URI).then(async () => {
      if (!(await Product.countDocuments())) {
        const P = (name, brand, category, scale, price, stock, color, limited, image) => ({ name, brand, category, scale, price, stock, color, limited: !!limited, image, description: name + ' by ' + brand + ': detailed die-cast replica with rubber tyres.' });
        await Product.insertMany([P('Lamborghini Aventador SVJ', 'Maisto', 'Supercars', '1:18', 6499, 12, '#7aa800'), P('Ferrari SF90 Stradale', 'Bburago', 'Supercars', '1:24', 3299, 20, '#d32f2f', 0, '/img/ferrari-sf90.png'), P('Porsche 911 Carrera RS', 'Minichamps', 'Classic Cars', '1:43', 2799, 15, '#999999', 0, '/img/porsche-911.png'), P('Jaguar E-Type', 'Corgi', 'Classic Cars', '1:43', 2499, 9, '#0b6e4f', 0, '/img/jaguar%20e%20type.jpeg'), P('Nissan Skyline GT-R R34', 'Tomica', 'JDM Legends', '1:64', 799, 40, '#2d6bff', 0, '/img/skyline-r34.png'), P('Toyota Supra MK4', 'Hot Wheels', 'JDM Legends', '1:64', 599, 50, '#ff8a00', 0, '/img/White%20Toyota%20Supra%20MK4%20Studio%20Spotlight.png'), P('Ford Mustang Boss 429', 'Greenlight', 'Muscle Cars', '1:24', 2199, 14, '#c9a800', 0, '/img/ford%20mustang%20boss.jpeg'), P('Dodge Charger R/T', 'Auto World', 'Muscle Cars', '1:24', 2399, 10, '#111111', 0, '/img/Glossy%20Black%20Dodge%20Charger%20R_T%20in%20Studio%20Lighting.png'), P('McLaren MP4/4', 'Minichamps', 'Formula Racing', '1:43', 4299, 8, '#bbbbbb', 0, '/img/mclaren%20%20mp4-4.jpeg'), P('Mercedes-AMG Petronas F1', 'Bburago', 'Formula Racing', '1:43', 3499, 10, '#00a19b', 1, '/img/Mercedes-AMG%20Petronas%20F1%20Model%20Car.png'), P('Land Rover Defender 90', 'Welly', 'Off-Road Machines', '1:24', 1899, 18, '#7a8450', 0, '/img/defender%2090.jpeg'), P('Gold Chase Skyline', 'Hot Wheels', 'Limited Editions', '1:64', 3999, 3, '#d4a800', 1, '/img/gold%20chase%20skyline.jpeg')]);
        await Coupon.updateOne({ code: 'PITSTOP10' }, { percent: 10, active: true }, { upsert: true });
      }
      const em = (E.ADMIN_EMAIL || '').toLowerCase();
      if (em && E.ADMIN_PASSWORD && !(await User.findOne({ email: em }))) await User.create({ name: 'Admin', email: em, role: 'admin', password: await bcrypt.hash(E.ADMIN_PASSWORD, 12) });
    }).catch(err => { dbReady = null; throw err; });
  }
  return dbReady;
}
app.use('/api', (q, s, n) => connectDb().then(() => n(), n));
const w = f => (q, s, n) => Promise.resolve(f(q, s, n)).catch(n), bad = (m, c = 400) => Object.assign(new Error(m), { status: c });
const sign = u => jwt.sign({ id: u._id, role: u.role }, E.JWT_SECRET, { expiresIn: '7d' });
const auth = (q, s, n) => { try { q.u = jwt.verify((q.headers.authorization || '').slice(7), E.JWT_SECRET); n(); } catch { s.status(401).json({ error: 'Please log in' }); } };
const adm = [auth, (q, s, n) => q.u.role === 'admin' ? n() : s.status(403).json({ error: 'Admins only' })];
const pub = u => ({ id: u._id, name: u.name, email: u.email, role: u.role, address: u.address, wishlist: u.wishlist });
const gw = () => E.RAZORPAY_KEY_ID && E.RAZORPAY_KEY_SECRET && new Razorpay({ key_id: E.RAZORPAY_KEY_ID, key_secret: E.RAZORPAY_KEY_SECRET });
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
  if (!comment) throw bad('Please write a comment');
  const [u, bought] = await Promise.all([User.findById(q.u.id), Order.exists({ user: q.u.id, paid: true, 'items.product': q.params.id })]);
  s.json(await Review.create({ product: q.params.id, user: q.u.id, name: u ? u.name : 'Collector', rating, comment, verified: !!bought }));
}));
app.post('/api/products', adm, w(async (q, s) => s.json(await Product.create(q.body))));
app.put('/api/products/:id', adm, w(async (q, s) => s.json(await Product.findByIdAndUpdate(q.params.id, q.body, { new: true }))));
app.delete('/api/products/:id', adm, w(async (q, s) => { await Product.findByIdAndDelete(q.params.id); s.json({ ok: 1 }); }));
async function checkCoupon(code, subtotal) {
  if (!code) return null;
  const c = await Coupon.findOne({ code: String(code).toUpperCase(), active: true });
  if (!c) throw bad('Invalid code');
  if (c.expiresAt && c.expiresAt < new Date()) throw bad('Coupon expired');
  if (c.maxUses && c.usedCount >= c.maxUses) throw bad('Coupon usage limit reached');
  if (subtotal != null && c.minOrder && subtotal < c.minOrder) throw bad('Minimum order ₹' + c.minOrder + ' required');
  return c;
}
async function price(items, code) {
  const ps = await Product.find({ _id: { $in: items.map(i => i.id) } });
  const lines = items.map(i => { const p = ps.find(x => String(x._id) === String(i.id)); if (!p) throw bad('An item in your cart no longer exists'); const qty = Math.max(1, Math.min(10, +i.qty || 1)); if (p.stock < qty) throw bad(p.name + ': only ' + p.stock + ' left'); return { product: p._id, name: p.name, price: p.price, qty }; });
  const subtotal = lines.reduce((a, l) => a + l.price * l.qty, 0), c = code ? await checkCoupon(code, subtotal) : null, discount = c ? Math.round(subtotal * c.percent / 100) : 0, shipping = subtotal - discount >= 2999 ? 0 : 99;
  return { lines, subtotal, discount, shipping, total: subtotal - discount + shipping, coupon: c ? c.code : undefined };
}
app.post('/api/coupon', w(async (q, s) => { const c = await checkCoupon(q.body.code, q.body.subtotal); s.json({ code: c.code, percent: c.percent, minOrder: c.minOrder || 0 }); }));
app.post('/api/orders', auth, w(async (q, s) => {
  const { items, code, address: a = {} } = q.body; if (!items || !items.length) throw bad('Cart is empty');
  if (!a.name || !a.line1 || !a.city || !a.state || !/^[1-9]\d{5}$/.test(a.pincode || '') || !/^[6-9]\d{9}$/.test(a.phone || '')) throw bad('Enter a valid name, address, 6-digit PIN and 10-digit mobile');
  const g = gw(); if (!g) throw bad('Payment gateway not configured', 503);
  const p = await price(items, code), r = await g.orders.create({ amount: p.total * 100, currency: 'INR', receipt: 'ps_' + Date.now() });
  const o = await Order.create({ user: q.u.id, items: p.lines, address: a, subtotal: p.subtotal, discount: p.discount, shipping: p.shipping, total: p.total, coupon: p.coupon, rzp: r.id });
  s.json({ orderId: o._id, rzp: r.id, amount: r.amount, key: E.RAZORPAY_KEY_ID });
}));
app.post('/api/orders/verify', auth, w(async (q, s) => {
  const { orderId, razorpay_order_id: oid, razorpay_payment_id: pid, razorpay_signature: sig = '' } = q.body, o = await Order.findOne({ _id: orderId, user: q.u.id, rzp: oid }); if (!o) throw bad('Order not found', 404);
  const exp = crypto.createHmac('sha256', E.RAZORPAY_KEY_SECRET).update(oid + '|' + pid).digest('hex');
  if (exp.length !== sig.length || !crypto.timingSafeEqual(Buffer.from(exp), Buffer.from(sig))) throw bad('Payment verification failed');
  if (!o.paid) { o.paid = true; o.status = 'confirmed'; o.payment = pid; await o.save(); for (const i of o.items) await Product.updateOne({ _id: i.product }, { $inc: { stock: -i.qty } }); if (o.coupon) await Coupon.updateOne({ code: o.coupon }, { $inc: { usedCount: 1 } }); }
  s.json(o);
}));
app.get('/api/orders/mine', auth, w(async (q, s) => s.json(await Order.find({ user: q.u.id, paid: true }).sort('-createdAt'))));
app.get('/api/orders/:id', auth, w(async (q, s) => { const o = await Order.findOne({ _id: q.params.id, ...(q.u.role === 'admin' ? {} : { user: q.u.id }) }); if (!o) throw bad('Not found', 404); s.json(o); }));
app.post('/api/returns', auth, w(async (q, s) => {
  const o = await Order.findOne({ _id: q.body.orderId, user: q.u.id, paid: true }); if (!o) throw bad('Order not found', 404);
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
app.patch('/api/admin/returns/:id', adm, w(async (q, s) => { if (!['requested', 'approved', 'rejected', 'refunded'].includes(q.body.status)) throw bad('Bad status'); s.json(await ReturnReq.findByIdAndUpdate(q.params.id, { status: q.body.status }, { new: true })); }));
app.post('/api/admin/coupons', adm, w(async (q, s) => s.json(await Coupon.create({ code: q.body.code, percent: Math.min(90, +q.body.percent || 10), minOrder: Math.max(0, +q.body.minOrder || 0), ...(q.body.expiresAt ? { expiresAt: new Date(q.body.expiresAt) } : {}), ...(q.body.maxUses ? { maxUses: +q.body.maxUses } : {}) }))));
app.delete('/api/admin/coupons/:id', adm, w(async (q, s) => { await Coupon.findByIdAndDelete(q.params.id); s.json({ ok: 1 }); }));

const CSS = `*{box-sizing:border-box;-webkit-tap-highlight-color:transparent}html{scroll-behavior:smooth}body{margin:0;overflow-x:hidden;font:15px/1.6 system-ui,-apple-system,Segoe UI,sans-serif;color:#f5f5f5;background:#000}a{color:inherit}button,a,input,select{touch-action:manipulation}
header{display:flex;align-items:center;gap:28px;padding:18px 5vw;border-bottom:1px solid #e5e5e5;position:sticky;top:0;z-index:10;background:rgba(255,255,255,.94);color:#111;backdrop-filter:blur(8px);flex-wrap:wrap}
.logo{font-weight:700;letter-spacing:.2em;text-decoration:none;color:#111}nav{display:flex;gap:22px;margin-left:auto;flex-wrap:wrap;align-items:center}nav a{text-decoration:none;color:#555}nav a:hover{color:#111}.nav-ico{display:inline-flex;align-items:center;gap:5px}#who{display:inline-flex;align-items:center;gap:12px}.nav-ico img{width:20px;height:20px;object-fit:contain;display:block;filter:brightness(0);opacity:.82;transition:opacity .15s,transform .15s}.nav-ico img[src*="icon-wish"]{width:14px;height:14px}.nav-ico img[src*="icon-user"]{width:22px;height:22px}.nav-ico img[src*="icon-cart"]{width:28px;height:28px}.nav-ico:hover img{opacity:1;transform:scale(1.08)}.nav-cc{font-size:11px;font-weight:700;background:#111;color:#fff;border-radius:999px;padding:1px 6px;line-height:1.3}
main{max-width:1100px;margin:0 auto;padding:6vh 5vw;min-height:70vh}main>*{animation:pgIn .24s ease-out both}@keyframes pgIn{from{opacity:0;transform:translateY(6px)}to{opacity:1;transform:none}}
h1{font-size:clamp(34px,7vw,80px);line-height:1.02;font-weight:600;letter-spacing:-.03em;margin:0 0 24px}h2{font-weight:600;font-size:24px;margin:48px 0 16px}
.btn{display:inline-block;background:#fff;color:#000;border:1px solid #fff;padding:12px 26px;text-decoration:none;cursor:pointer;font:inherit}.btn:hover{background:#000;color:#fff}.btn.o{background:#000;color:#fff}.btn.o:hover{background:#fff;color:#000}.btn:disabled{opacity:.3}
.grid{display:grid;grid-template-columns:repeat(auto-fill,minmax(min(100%,230px),1fr));gap:40px 24px}.card{text-decoration:none}.img{aspect-ratio:1;display:grid;place-items:center;font-size:64px;background:#111;margin-bottom:10px;overflow:hidden}.img img{width:100%;height:100%;object-fit:contain}.img:has(img){background:#000}
.card small,.muted{color:#999}.card:hover .img{background:#1a1a1a}.tag{font-size:11px;letter-spacing:.1em;text-transform:uppercase;color:#ff4d4d}.chips a{margin-right:18px;color:#999;text-decoration:none}.chips a.on{color:#fff;border-bottom:1px solid #fff}
.row{display:flex;gap:14px;align-items:center;flex-wrap:wrap;padding:14px 0;border-bottom:1px solid #222}.row>:first-child{flex:1 1 200px}input,select{font:inherit;padding:10px 12px;border:1px solid #333;background:#111;color:#f5f5f5;width:100%;border-radius:4px}input:focus,select:focus{outline:2px solid #fff}
form{display:grid;gap:14px;max-width:460px}label{display:grid;gap:4px;font-size:12px;text-transform:uppercase;letter-spacing:.08em;color:#aaa}.q{width:70px}.pd{display:grid;grid-template-columns:1fr 1fr;gap:6vw}.err{color:#ff5c5c}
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
footer{display:flex;flex-wrap:wrap;justify-content:center;text-align:center;gap:12px 24px;padding:40px 5vw;border-top:1px solid #222;color:#888}footer a{text-decoration:none}footer a:hover{color:#fff}
.adm-stats{display:grid;grid-template-columns:repeat(auto-fit,minmax(135px,1fr));gap:12px;margin:0 0 24px}
.adm-stat{background:#0e0e0e;border:1px solid #222;border-radius:8px;padding:14px 16px}.adm-stat small{display:block;color:#888;font-size:11px;text-transform:uppercase;letter-spacing:.08em;margin-bottom:4px}.adm-stat b{font-size:20px;font-weight:700}
.adm-tabs{display:flex;gap:8px;overflow-x:auto;padding-bottom:6px;margin-bottom:22px;border-bottom:1px solid #222;scrollbar-width:none}.adm-tabs::-webkit-scrollbar{display:none}
.adm-tab{flex:none;background:#111;color:#aaa;border:1px solid #2a2a2a;border-radius:999px;padding:8px 16px;font:inherit;font-size:13px;font-weight:600;cursor:pointer;transition:all .15s}.adm-tab:hover{color:#fff;border-color:#555}.adm-tab.on{background:#e10600;border-color:#e10600;color:#fff}
.adm-bar{display:flex;gap:12px;align-items:center;justify-content:space-between;flex-wrap:wrap;margin-bottom:18px}.adm-bar input{max-width:300px;flex:1 1 180px}
.adm-panel{background:#0b0b0b;border:1px solid #222;border-radius:10px;padding:18px;margin-bottom:20px}
.adm-form{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:14px;max-width:none}.adm-form .full{grid-column:1/-1}.adm-checks{display:flex;gap:20px;flex-wrap:wrap;align-items:center}
.adm-card{display:flex;gap:12px 16px;align-items:center;justify-content:space-between;flex-wrap:wrap;padding:14px 16px;background:#0b0b0b;border:1px solid #1e1e1e;border-radius:8px;margin-bottom:10px}
.adm-card-main{flex:1 1 220px;min-width:0}.adm-card-actions{display:flex;gap:10px;align-items:center;flex-wrap:wrap}
.adm-track{display:flex;gap:8px;flex-wrap:wrap;align-items:center;max-width:none}.adm-track input{width:130px;flex:1 1 110px}
.adm-pill{display:inline-block;padding:2px 8px;border-radius:999px;font-size:11px;font-weight:600;background:#1a1a1a;color:#ccc}.adm-pill.low{background:rgba(225,6,0,.18);color:#ff6b6b}
.adm-cf{display:grid;grid-template-columns:repeat(auto-fit,minmax(130px,1fr));gap:10px;max-width:none;align-items:end}
@media(max-width:760px){header{padding:12px 4vw;gap:8px 12px;justify-content:space-between}.logo{font-size:14px;letter-spacing:.14em}nav{margin:0 0 0 auto;width:auto;gap:10px 12px;font-size:13px}main{padding:4vh 4vw}input,select{font-size:16px}.pd{grid-template-columns:1fr}.adm-form{grid-template-columns:1fr}.adm-track input{width:100%}.space{height:min(76vh,560px);min-height:420px}.title{left:4vw;bottom:76px;font-size:clamp(30px,9vw,48px)}.hero-cta{left:4vw;right:4vw;bottom:20px}}
@media(max-width:520px){.grid{grid-template-columns:repeat(2,1fr);gap:14px}.pg-grid{gap:1rem}.pg-card{padding:12px}.btn{padding:10px 18px;font-size:14px}}
@media(max-width:350px){.grid{grid-template-columns:1fr}}
.space{position:relative;width:100%;height:calc(100vh - 61px);min-height:520px;overflow:hidden;background:#fff;color:#111;font-family:Archivo,sans-serif}
.bokeh-wrap{position:relative;width:100vw;margin-left:calc(50% - 50vw);margin-top:-6vh;margin-bottom:-6vh;padding:6vh 5vw 8vh;overflow:hidden;background:radial-gradient(ellipse at 50% 45%,#ffd6d6 0%,#fff 72%);color:#111}
.ps-news+.bokeh-wrap{margin-top:0}
.ps-news{--red:#e10600;--ink:#050304;--paper:#fff;color:#fff;width:100vw;margin-left:calc(50% - 50vw);margin-top:-6vh;margin-bottom:0}
.ab{--bg:#fff;--ink:#0b0b0b;--red:#e10600;--mute:#666;width:100vw;margin-left:calc(50% - 50vw);margin-bottom:-6vh;background:var(--bg);color:var(--ink);font-family:"Instrument Sans",system-ui,sans-serif;overflow-x:clip}
.ab *{box-sizing:border-box}.ab h2,.ab h3,.ab h4{font-family:"Big Shoulders Display","Arial Narrow",sans-serif;line-height:.96}:where(.ab ul,.ab ol){list-style:none;margin:0;padding:0}
.ab-wrap{max-width:1160px;margin:0 auto;padding:clamp(4rem,8vw,7rem) clamp(1.25rem,6vw,4rem) 0;text-align:center}
.ab-title{font-size:clamp(3.2rem,9vw,8.5rem);font-weight:900;text-transform:uppercase;max-width:14ch;margin:0 auto}
.ab-title i{font-style:normal;color:var(--red)}
.ab-intro{display:grid;grid-template-columns:1fr;gap:2rem;max-width:740px;margin:2.5rem auto 0;justify-items:center}
.ab-intro p{margin:0;font-size:1.15rem;line-height:1.65;max-width:42rem}
.ab-feat p{margin:0 0 .9rem;color:var(--mute);font-size:.95rem}
.ab-feat ul{display:flex;flex-wrap:wrap;gap:.6rem;justify-content:center}
.ab-feat li{border:1px solid #0b0b0b40;padding:.45rem 1rem;font-size:.95rem}
.ab-h{font-size:clamp(2.2rem,4.5vw,3.8rem);font-weight:900;text-transform:uppercase;margin:clamp(4rem,8vw,6.5rem) auto 2.5rem;text-align:center}
.ab-scales{max-width:860px;margin:0 auto;text-align:center}
.ab-scales li{display:grid;grid-template-columns:7rem 1fr 9rem;gap:1.5rem;align-items:center;padding:1.15rem 0;border-top:1px solid #0b0b0b26}
.ab-scales li:last-child{border-bottom:1px solid #0b0b0b26}
.ab-sc{font-family:"Big Shoulders Display",sans-serif;font-size:2.6rem;font-weight:900}
.ab-bar{height:14px;background:#0b0b0b12;position:relative;overflow:hidden}
.ab-bar span{position:absolute;inset:0 auto 0 0;width:100%;background:var(--ink);transform-origin:left;transition:background .25s}
.ab-scales li:hover .ab-bar span{background:var(--red)}
.ab-bar+div b{display:block;font-weight:600}.ab-bar+div small{color:var(--mute)}
.ab-note{margin:1.25rem auto 0;color:var(--mute);font-size:.85rem;text-align:center}
.ab-crit{max-width:860px;margin:0 auto;border-top:2px solid var(--ink);text-align:center}
.ab-crit li{display:grid;grid-template-columns:1fr;gap:.45rem;padding:1.4rem 0;border-bottom:1px solid #0b0b0b26;justify-items:center}
.ab-crit h4{font-size:clamp(1.8rem,3vw,2.5rem);font-weight:800;text-transform:uppercase;margin:0}
.ab-crit p{margin:0;font-size:1.08rem;line-height:1.55}
.top-shot{position:relative;width:100vw;margin-left:calc(50% - 50vw);margin-top:clamp(3.5rem,7vw,5.5rem);height:clamp(360px,62vh,580px);overflow:hidden;background:#000}
.top-shot canvas{position:absolute;inset:0;width:100%;height:100%;display:block}
.top-vig{position:absolute;inset:0;pointer-events:none;background:radial-gradient(ellipse at center,transparent 50%,rgba(0,0,0,.58) 100%)}
.ab-care{background:#0b0b0b;color:#fff;margin-top:0;padding:clamp(3.5rem,7vw,6rem) clamp(1.25rem,6vw,4rem);text-align:center}
.ab-care>div{max-width:1160px;margin:0 auto}
.ab-care .ab-h{margin:0 auto 2.5rem}
.ab-care ul{display:grid;grid-template-columns:repeat(3,1fr);gap:1.5rem 2.5rem;text-align:center}
.ab-care li{padding:1.5rem 0;border-top:2px solid var(--red);font-size:1.08rem;line-height:1.5;text-transform:capitalize}
.ab-about{background:#0b0b0b;color:#f5f5f5;padding:clamp(3.5rem,7vw,5.5rem) clamp(1.25rem,6vw,4rem);text-align:center;border-top:1px solid #222}
.ab-about-in{max-width:700px;margin:0 auto}
.ab-about h3{font-size:clamp(2.2rem,4.5vw,3.8rem);font-weight:900;text-transform:uppercase;margin:0 0 1.4rem;color:#fff}
.ab-about p{margin:0;font-size:1.08rem;line-height:1.75;color:#d6d0c8}
.sp{position:relative;overflow:hidden;container-type:size;background:#fff;width:100%;height:clamp(420px,68vh,640px);touch-action:pan-y;cursor:grab;isolation:isolate}
.sp-car{position:absolute;inset:0;width:100%;height:100%;display:block;pointer-events:none;z-index:2}
.sp-sh{position:absolute;left:50%;bottom:14%;width:min(360px,56vw);height:48px;transform:translateX(-50%);border-radius:50%;background:radial-gradient(closest-side,rgba(0,0,0,.16),transparent);pointer-events:none;z-index:1}
#hang-tilt{display:none;position:absolute;right:14px;bottom:14px;z-index:9;border:1.5px solid #111;background:#fff;color:#111;padding:7px 14px;border-radius:99px;font:600 12px system-ui,sans-serif;cursor:pointer}
@media (hover:none){#hang-tilt.show{display:inline-block}}
@media (max-width:899px){.ab-intro{grid-template-columns:1fr;gap:2rem}.ab-scales li{grid-template-columns:4.6rem 1fr;gap:.4rem 1rem}.ab-sc{font-size:2rem}.ab-scales li>div:nth-child(3){grid-column:1/-1}.ab-crit li{grid-template-columns:1fr;gap:.3rem}.ab-care ul{grid-template-columns:1fr}}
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
.ps-slide{flex:0 0 100%;min-height:420px;display:grid;grid-template-columns:1fr 1fr;align-items:center;gap:2rem;padding:3rem clamp(1.5rem,8vw,7rem);background:radial-gradient(60% 90% at 80% 50%,color-mix(in srgb,var(--accent) 35%,transparent),transparent 70%),var(--ink)}
.ps-info{max-width:30rem;margin:0 auto;text-align:center}
.ps-tag{display:inline-block;background:var(--accent);color:#000;font-weight:700;font-size:.85rem;padding:.25rem .7rem;transform:skewX(-10deg)}
.ps-info h2{margin:1rem 0 .6rem;font-size:clamp(2rem,4.6vw,3.6rem);line-height:1;font-weight:800;letter-spacing:-.01em}
.ps-info p{margin:0 auto 1.5rem;color:#cfc8c8;font-size:1.05rem;line-height:1.5}
.ps-row{display:flex;align-items:center;justify-content:center;gap:1.2rem;flex-wrap:wrap}
.ps-price{font-size:1.5rem}
.ps-btn{background:#fff;color:#000;text-decoration:none;font-weight:700;padding:.8rem 1.6rem;border-radius:2px;transition:background .2s,color .2s,transform .2s}
.ps-btn:hover{background:var(--accent);transform:translateY(-2px)}
.ps-btn:focus-visible,.ps-arrow:focus-visible,.ps-dot:focus-visible{outline:2px solid #fff;outline-offset:3px}
.ps-visual{display:grid;place-items:center;min-height:260px}
.ps-visual img{max-width:100%;max-height:340px;object-fit:contain;filter:drop-shadow(0 30px 30px #000)}
.ps-ghost{font-weight:900;font-size:clamp(2.5rem,7vw,5.5rem);line-height:.95;text-align:center;color:transparent;-webkit-text-stroke:2px var(--accent);opacity:.7}
.ps-arrow{position:absolute;top:50%;translate:0 -50%;width:44px;height:44px;border:1px solid #fff5;background:#000a;color:#fff;font-size:1.6rem;cursor:pointer;transition:background .2s;z-index:2}
.ps-arrow:hover{background:var(--red)}
.ps-prev{left:.75rem}.ps-next{right:.75rem}
.ps-dots{position:absolute;bottom:1rem;left:50%;translate:-50% 0;display:flex;gap:.5rem;z-index:2}
.ps-dot{width:34px;height:4px;padding:0;border:0;background:#fff4;cursor:pointer;overflow:hidden}
.ps-fill{display:block;height:100%;background:var(--red);transform-origin:left;animation:ps-fill linear forwards}
@keyframes ps-fill{from{transform:scaleX(0)}to{transform:scaleX(1)}}
@media (max-width:760px){.ps-slide{grid-template-columns:1fr;padding:2rem 1.25rem 3.5rem;min-height:520px;text-align:center}.ps-visual{order:-1;min-height:180px}.ps-arrow{display:none}}
@media (prefers-reduced-motion:reduce){.ps-ticker-track{animation:none}.ps-track{transition:none}.ps-fill{animation:none;transform:scaleX(1)}}
.bokeh-wrap.full{min-height:70vh}
.bokeh-wrap .img{background:rgba(255,255,255,.7);border:1px solid rgba(0,0,0,.1)}
.bokeh-wrap .img:has(img){background:#000}
.bokeh-wrap .muted{color:#555}
.bokeh-wrap .row{border-bottom:1px solid rgba(0,0,0,.14)}
.bokeh-wrap input,.bokeh-wrap select{background:#fff;color:#111;border:1px solid #bbb}
.bokeh-wrap .btn{background:#111;color:#fff;border-color:#111}.bokeh-wrap .btn:hover{background:#e10600;border-color:#e10600;color:#fff}
.bokeh-wrap .btn.o{background:rgba(255,255,255,.85);color:#111;border-color:#111}.bokeh-wrap .btn.o:hover{background:#111;color:#fff}
.bokeh-canvas{position:absolute;inset:0;width:100%;height:100%;display:block;z-index:0;pointer-events:none}
.bokeh-grid{position:absolute;inset:0;z-index:1;pointer-events:none;opacity:.18;background-image:linear-gradient(rgba(0,0,0,.22) 1px,transparent 1px),linear-gradient(90deg,rgba(0,0,0,.22) 1px,transparent 1px);background-size:4px 4px}
.bokeh-vig{position:absolute;inset:0;z-index:1;pointer-events:none;background:radial-gradient(ellipse at 50% 50%,transparent 55%,rgba(255,255,255,.55) 100%)}
.bokeh-inner{position:relative;z-index:2;max-width:1400px;margin:0 auto}
.pg{color:#111}.pg-title{margin:0 0 1rem;font-size:clamp(1.8rem,3vw,2.6rem);font-weight:800;color:#111}
.pg-tabs{display:flex;gap:.5rem;overflow-x:auto;padding-bottom:.5rem;margin-bottom:1.5rem;scrollbar-width:none}
.pg-tabs::-webkit-scrollbar{display:none}
.pg-tab{flex:none;background:rgba(255,255,255,.78);color:#222;border:1px solid rgba(0,0,0,.22);padding:.5rem 1rem;text-decoration:none;cursor:pointer;transition:background .2s,color .2s,border-color .2s}
.pg-tab:hover{border-color:#e10600;color:#e10600}
.pg-tab.on{background:#e10600;border-color:#e10600;color:#fff;font-weight:700}
.pg-tab:focus-visible{outline:2px solid #111;outline-offset:2px}
.pg-grid{display:grid;gap:1.5rem;grid-template-columns:repeat(auto-fill,minmax(min(100%,300px),1fr))}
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
.float{position:relative;width:min(960px,94vw);height:min(600px,66vh)}
.float canvas{width:100%;height:100%;border:0;outline:none;background:transparent;position:relative;z-index:2;display:block}
.title{position:absolute;left:5vw;bottom:48px;z-index:5;font-weight:800;font-size:clamp(40px,6vw,84px);line-height:.95;letter-spacing:-.03em;pointer-events:none}
.title span{display:inline-block;animation:li 1s cubic-bezier(.2,.9,.3,1.2) both;animation-delay:calc(1.5s + var(--i)*70ms)}
.title .red{color:#E10600}
.hero-cta{position:absolute;right:5vw;bottom:52px;z-index:5;display:flex;gap:12px;flex-wrap:wrap}
@keyframes li{from{opacity:0;transform:translateY(60%);filter:blur(12px)}}
.c{position:fixed;top:0;bottom:0;left:0;width:50%;z-index:99;pointer-events:none;background:#fff;animation:cl 1.3s .5s cubic-bezier(.7,0,.2,1) forwards}
.c.right{left:auto;right:0;background:#fff;animation-name:cr}
.loader{position:fixed;inset:0;z-index:100;display:flex;flex-direction:column;align-items:center;justify-content:center;pointer-events:none;text-align:center;transition:opacity .45s ease}
.space:not(.wait) .loader{opacity:0}
.loader-brand{font-weight:800;font-size:clamp(34px,6vw,72px);letter-spacing:.18em;color:#111;text-transform:uppercase}
.roll-wrap{height:28px;overflow:hidden;margin-top:10px}
.roll{display:flex;flex-direction:column;animation:roll 6s cubic-bezier(.65,0,.35,1) infinite}
.roll span{height:28px;line-height:28px;font-size:13px;letter-spacing:.26em;text-transform:uppercase;color:rgba(17,17,17,.65)}
@keyframes roll{0%,18%{transform:translateY(0)}25%,43%{transform:translateY(-28px)}50%,68%{transform:translateY(-56px)}75%,93%{transform:translateY(-84px)}100%{transform:translateY(-112px)}}
@keyframes cl{to{transform:translateX(-101%)}}
@keyframes cr{to{transform:translateX(101%)}}
@keyframes sc{from{transform:translateX(36px) scale(.76);opacity:0}to{transform:translateX(0) scale(1);opacity:1}}
@media (prefers-reduced-motion:reduce){.space *{animation:none!important}.c,.loader{display:none}}
.wait .c,.wait .stage,.wait .title span{animation-play-state:paused!important}
.wait .float{opacity:0}`;
const PAGE = `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Pit Stop — die-cast collectibles</title><meta name="description" content="Die-cast toy cars and collectibles in India."><link rel="preconnect" href="https://fonts.googleapis.com"><link rel="preconnect" href="https://fonts.gstatic.com" crossorigin><link rel="preconnect" href="https://cdnjs.cloudflare.com"><link rel="stylesheet" href="https://fonts.googleapis.com/css2?family=Archivo:wght@400;800&family=Big+Shoulders+Display:wght@700;900&family=Instrument+Sans:wght@400;500;600&display=swap"><script src="https://accounts.google.com/gsi/client" async defer></script><script>window.__G_CID=__G_CID__;</script><style>${CSS}</style></head><body>
<header><a class="logo" href="#/">PIT STOP</a><nav><a href="#/shop">Shop</a><a href="#/wish" class="nav-ico" aria-label="Wishlist" title="Wishlist"><img src="/img/icon-wish.png" alt="Wishlist"></a><span id="who"></span><a href="#/cart" class="nav-ico" aria-label="Cart" title="Cart"><img src="/img/icon-cart.png" alt="Cart"><span class="nav-cc" id="cc">0</span></a></nav></header>
<section class="space wait" id="space" style="display:none"><div class="c" aria-hidden="true"></div><div class="c right" aria-hidden="true"></div><div class="loader" aria-hidden="true"><div class="loader-brand">Pit Stop</div><div class="roll-wrap"><div class="roll"><span>Warming up the engine</span><span>Tuning the chassis</span><span>Polishing die-cast</span><span>Entering the garage</span><span>Warming up the engine</span></div></div></div><canvas id="bg-collage" aria-hidden="true"></canvas><div class="stage"><div class="float"><canvas id="car" aria-label="BMW G82 M4 with Adro Kit 2022"></canvas></div></div></section>
<main id="app"></main><footer>${['contact', 'faq', 'shipping', 'privacy', 'terms'].map(p => `<a href="#/info/${p}">${p === 'faq' ? 'FAQ' : p[0].toUpperCase() + p.slice(1)}</a>`).join('')}</footer>
<script src="https://cdnjs.cloudflare.com/ajax/libs/three.js/r128/three.min.js"></script>
<script src="https://cdn.jsdelivr.net/npm/three@0.128.0/examples/js/loaders/GLTFLoader.js"></script>
<script src="https://cdnjs.cloudflare.com/ajax/libs/gsap/3.12.5/gsap.min.js"></script>
<script src="https://cdnjs.cloudflare.com/ajax/libs/gsap/3.12.5/ScrollTrigger.min.js"></script>
<script>(${client.toString()})()</script></body></html>`;
function client() {
  const app = document.getElementById('app'), inr = n => '₹' + Number(n || 0).toLocaleString('en-IN'), esc = t => String(t == null ? '' : t).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const CATS = ['Supercars', 'Classic Cars', 'JDM Legends', 'Muscle Cars', 'Formula Racing', 'Vintage Collectibles', 'Limited Editions', 'Off-Road Machines'], STEPS = ['confirmed', 'packed', 'shipped', 'delivered'];
  let user = null, cart = JSON.parse(localStorage.cart || '[]'), code = localStorage.code || '', cp = null;
  const api = async (p, m = 'GET', b) => { const r = await fetch('/api' + p, { method: m, headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + (localStorage.tok || '') }, body: b && JSON.stringify(b) }); const d = await r.json().catch(() => ({})); if (!r.ok) throw new Error(d.error || 'Something went wrong'); return d; };
  const save = () => { localStorage.cart = JSON.stringify(cart); document.getElementById('cc').textContent = cart.reduce((a, c) => a + c.qty, 0); };
  const stock = p => p.stock < 1 ? 'Sold out' : p.stock < 5 ? 'Only ' + p.stock + ' left' : 'In stock';
  const card = p => { A.cache[p._id] = p; const badge = p.stock < 1 ? 'Sold out' : p.limited ? 'Rare' : p.stock < 5 ? 'Low stock' : ''; return `<a class="pg-card" href="#/p/${p._id}">${badge ? `<span class="pg-badge">${badge}</span>` : ''}<div class="img">${p.image ? `<img loading="lazy" decoding="async" src="${esc(p.image)}" alt="${esc(p.name)}">` : '<span style="color:' + esc(p.color || '#999') + '">●</span>'}</div><b>${esc(p.name)}</b><small class="muted">${esc(p.brand)} · ${esc(p.scale)} · ${stock(p)}</small><small class="muted" style="font-size:11px;line-height:1.35;margin-top:6px">Images are for representation purposes only and not real; colours are subject to change.</small><div class="pg-foot"><strong>${inr(p.price)}</strong><button class="pg-add" ${p.stock < 1 ? 'disabled' : ''} onclick="event.preventDefault();event.stopPropagation();A.add('${p._id}',1);this.textContent='Added'">Add to cart</button></div></a>`; };
  const steps = s => '<div class="steps">' + STEPS.map((x, i) => `<i class="${STEPS.indexOf(s) >= i ? 'on' : ''}">${x}</i>`).join('') + (s === 'cancelled' ? '<i class="on">cancelled</i>' : '') + '</div>';
  const totals = () => { const sub = cart.reduce((a, c) => a + c.price * c.qty, 0), d = cp ? Math.round(sub * cp.percent / 100) : 0, sh = cart.length && sub - d < 2999 ? 99 : 0; return { sub, d, sh, t: sub - d + sh }; };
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
    add: (id, qty) => { const p = A.cache[id]; const i = cart.find(c => c.id === id); if (i) i.qty = Math.min(p.stock, Math.min(10, i.qty + qty)); else cart.push({ id, name: p.name, price: p.price, stock: p.stock, qty: Math.min(qty, p.stock) }); save(); },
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
    retStatus: async (id, s) => { await api('/admin/returns/' + id, 'PATCH', { status: s }); },
    delp: async id => { if (confirm('Delete product?')) { await api('/products/' + id, 'DELETE'); route(); } },
    editp: async id => { A.edit = id ? await api('/products/' + id) : null; A.tab = 'products'; A.showForm = true; route(); },
    delc: async id => { await api('/admin/coupons/' + id, 'DELETE'); route(); }, cache: {}
  };
  const views = {
    home: async () => {
      const NEWS = [
        'Mercedes-AMG Petronas F1 is IN STOCK — Limited time offer!',
        'New drop: Ferrari SF90 Stradale is live',
        'Free shipping on orders above ₹2,999',
        'Rare finds restocked every Friday, 7 PM IST',
        'Use code PITSTOP10 for 10% off your first order',
        'Limited Editions: only 50 pieces per model'
      ];
      const SLIDES = [
        { tag: 'In stock · Limited time offer', title: 'Mercedes-AMG Petronas F1', text: '1:43 die-cast Formula Racing collector edition. In stock now for a limited time.', price: '₹3,499', cta: 'Shop Mercedes-AMG', link: '#/shop/Formula%20Racing', image: '/img/Mercedes-AMG%20Petronas%20F1%20Model%20Car.png', color: '#00a19b' },
        { tag: 'New arrival', title: 'Ferrari SF90 Stradale', text: '1:24 die-cast with sculpted aero and a detailed hybrid engine bay.', price: '₹3,299', cta: 'Shop now', link: '#/shop/Supercars', image: '/img/ferrari-sf90.png', color: '#e10600' },
        { tag: 'Rare find', title: 'Porsche 911 Carrera RS', text: 'Classic 1:43 collector edition. Once they are gone, they are gone.', price: '₹2,799', cta: 'Shop Limited Editions', link: '#/shop/Limited%20Editions', image: '/img/porsche-911.png', color: '#c9c9c9' },
        { tag: 'Collection', title: 'JDM Legends', text: 'Skyline GT-R R34, Supra MK4 and more. Iconic street machines in stock.', price: 'From ₹599', cta: 'Browse JDM', link: '#/shop/JDM%20Legends', image: '/img/skyline-r34.png', color: '#1f4bff' },
        { tag: 'Offer', title: 'Muscle & Free Shipping', text: 'Orders above ₹2,999 ship free across India — use PITSTOP10 for 10% off.', price: 'From ₹2,199', cta: 'Start shopping', link: '#/shop/Muscle%20Cars', image: '/img/ford%20mustang%20boss.jpeg', color: '#ffd400' }
      ];
      app.innerHTML = `<section class="ps-news" aria-label="Featured offers"><div class="ps-slider" id="ps-slider" tabindex="0" aria-roledescription="carousel"><div class="ps-track" id="ps-track">${SLIDES.map((s, k) => `<article class="ps-slide" aria-hidden="${k !== 0}" style="--accent:${s.color}"><div class="ps-info"><span class="ps-tag">${esc(s.tag)}</span><h2>${esc(s.title)}</h2><p>${esc(s.text)}</p><div class="ps-row">${s.price ? `<strong class="ps-price">${esc(s.price)}</strong>` : ''}<a class="ps-btn" href="${s.link}" tabindex="${k === 0 ? 0 : -1}">${esc(s.cta)}</a></div></div><div class="ps-visual">${s.image ? `<img src="${s.image}" alt="${esc(s.title)}" loading="${k === 0 ? 'eager' : 'lazy'}" decoding="async"${k === 0 ? ' fetchpriority="high"' : ''}>` : `<span class="ps-ghost">${esc(s.title)}</span>`}</div></article>`).join('')}</div><button class="ps-arrow ps-prev" id="ps-prev" aria-label="Previous slide">‹</button><button class="ps-arrow ps-next" id="ps-next" aria-label="Next slide">›</button><div class="ps-dots" id="ps-dots" role="tablist">${SLIDES.map((_, k) => `<button role="tab" aria-selected="${k === 0}" aria-label="Go to slide ${k + 1}" class="ps-dot${k === 0 ? ' on' : ''}" data-i="${k}"></button>`).join('')}</div></div></section><section class="ab" aria-labelledby="ab-t"><div class="ab-wrap"><h2 id="ab-t" class="ab-title rv">More than just miniature <i>cars.</i></h2><div class="ab-intro rv"><p>Diecast cars are miniature replicas of real-life automobiles, primarily manufactured using metal alloys such as zinc alloy. They recreate the design, proportions and details of actual vehicles, making them popular among automobile enthusiasts and collectors.</p><div class="ab-feat"><p>Depending on the model, they may feature:</p><ul><li>Opening doors</li><li>Detailed interiors</li><li>Working steering</li><li>Realistic wheels</li><li>Miniature engine details</li></ul></div></div><div class="ab-ribbon" aria-hidden="true"><div class="ps-ticker-track">${['Small scale. Serious passion.', 'Built for collectors', 'Precision in every detail', 'Legendary machines in miniature', 'Crafted for the display shelf', 'Driven by heritage'].concat(['Small scale. Serious passion.', 'Built for collectors', 'Precision in every detail', 'Legendary machines in miniature', 'Crafted for the display shelf', 'Driven by heritage']).map(s => `<span class="ab-ribbon-item">${s}</span>`).join('')}</div></div><h3 class="ab-h rv">Pick your scale</h3><ul class="ab-scales"><li class="rv"><span class="ab-sc">1:12</span><div class="ab-bar" role="img" aria-label="Approx. length 35–40 cm"><span data-w="1.000" style="transform:scaleX(1.000)"></span></div><div><b>35–40 cm*</b><small>Large display models</small></div></li><li class="rv"><span class="ab-sc">1:18</span><div class="ab-bar" role="img" aria-label="Approx. length 23–28 cm"><span data-w="0.700" style="transform:scaleX(0.700)"></span></div><div><b>23–28 cm*</b><small>Highly detailed collectibles</small></div></li><li class="rv"><span class="ab-sc">1:24</span><div class="ab-bar" role="img" aria-label="Approx. length 17–20 cm"><span data-w="0.500" style="transform:scaleX(0.500)"></span></div><div><b>17–20 cm*</b><small>Popular display size</small></div></li><li class="rv"><span class="ab-sc">1:32</span><div class="ab-bar" role="img" aria-label="Approx. length 13–15 cm"><span data-w="0.375" style="transform:scaleX(0.375)"></span></div><div><b>13–15 cm*</b><small>Compact collectibles</small></div></li><li class="rv"><span class="ab-sc">1:43</span><div class="ab-bar" role="img" aria-label="Approx. length 9–11 cm"><span data-w="0.275" style="transform:scaleX(0.275)"></span></div><div><b>9–11 cm*</b><small>Detailed compact models</small></div></li><li class="rv"><span class="ab-sc">1:64</span><div class="ab-bar" role="img" aria-label="Approx. length 6–8 cm"><span data-w="0.200" style="transform:scaleX(0.200)"></span></div><div><b>6–8 cm*</b><small>Small collectible cars</small></div></li></ul><p class="ab-note">* Approximate length. Bars show relative size.</p><h3 class="ab-h rv">What makes a model collectible</h3><ul class="ab-crit"><li class="rv"><h4>Rarity</h4><p>Limited production quantities or discontinued models.</p></li><li class="rv"><h4>Authenticity</h4><p>Officially licensed replicas.</p></li><li class="rv"><h4>Craftsmanship</h4><p>Quality of paint, interior and exterior detailing.</p></li><li class="rv"><h4>Scale accuracy</h4><p>How faithfully the miniature represents the original vehicle.</p></li><li class="rv"><h4>Condition</h4><p>Packaging, paintwork and overall preservation.</p></li></ul></div><div class="top-shot" id="top-shot" role="img" aria-label="Animated 3D scene of a red car arriving and stopping on a road in a green field"><canvas id="top-gl"></canvas><div class="top-vig"></div></div><div class="ab-care"><div><h3 class="ab-h rv">Looking after your collection</h3><ul><li class="rv">Keep models away from direct sunlight.</li><li class="rv">Use a soft microfiber cloth for dusting.</li><li class="rv">Avoid touching delicate exterior details unnecessarily.</li><li class="rv">Store original packaging safely.</li><li class="rv">Keep models in a dry environment.</li><li class="rv">Use enclosed display cabinets to reduce dust accumulation.</li></ul></div></div><div class="ab-about"><div class="ab-about-in rv"><h3>About Us</h3><p>Driven by a passion for automotive excellence, we bring together an exclusive world of miniature masterpieces inspired by the most iconic machines ever created. From timeless classics and legendary supercars to precision-crafted racing models, each piece represents a celebration of design, engineering, and craftsmanship. We believe collecting is more than an interest; it is an appreciation for the details, stories, and heritage behind every automobile. Our vision is to create a destination where enthusiasts and collectors can discover exceptional models, find rare favourites, and build collections that reflect their passion. Because true automotive excellence is never defined by size, but by the impression it leaves.</p></div></div><div class="sp" id="hang-stage" aria-label="Interactive hanging 3D model car"><div class="sp-sh"></div><canvas class="sp-car" id="hang-car"></canvas><button type="button" id="hang-tilt">Enable phone tilt</button></div></section>`;
      if (window.gsap && window.ScrollTrigger) {
        window.ScrollTrigger.getAll().forEach(t => t.kill());
        window.gsap.registerPlugin(window.ScrollTrigger);
        if (!window.matchMedia('(prefers-reduced-motion: reduce)').matches) {
          window.gsap.set('.rv', { opacity: 0 });
          window.ScrollTrigger.batch('.rv', { start: 'top 92%', once: true, onEnter: e => window.gsap.fromTo(e, { y: 24, opacity: 0 }, { y: 0, opacity: 1, duration: 0.75, stagger: 0.08, ease: 'power2.out' }) });
          document.querySelectorAll('.ab-bar span').forEach(b => { window.gsap.from(b, { scaleX: 0, duration: 1.0, ease: 'power3.out', scrollTrigger: { trigger: b, start: 'top 96%', once: true } }); });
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
        let tx = 0, ty = 0, cx = 0, cy = 0, gyro = false, az = 0, vz = 0, ax = 0, vx = 0, vis = true, hPivot = null, hRend = null, hScene = null, hCam = null;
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
        const tb = document.getElementById('hang-tilt');
        if (window.DeviceOrientationEvent && typeof DeviceOrientationEvent.requestPermission === 'function') {
          if (tb) tb.classList.add('show');
          tb.onclick = async () => {
            try { const p = await DeviceOrientationEvent.requestPermission(); if (p === 'granted') { onOrient(); tb.classList.remove('show'); } } catch { tb.textContent = 'Tilt unavailable'; }
          };
        } else if ('DeviceOrientationEvent' in window) onOrient();
        if (window.THREE && THREE.GLTFLoader) {
          try {
            hRend = new THREE.WebGLRenderer({ canvas: hc, antialias: true, alpha: true, powerPreference: 'high-performance' });
            hRend.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
            hRend.setClearColor(0x000000, 0);
            hRend.outputEncoding = THREE.sRGBEncoding;
            hRend.toneMapping = THREE.ACESFilmicToneMapping;
            hRend.toneMappingExposure = 0.95;
            hScene = new THREE.Scene(); hCam = new THREE.PerspectiveCamera(36, 1.5, 0.1, 100);
            const envC = document.createElement('canvas'); envC.width = 512; envC.height = 256;
            const eg = envC.getContext('2d'), egr = eg.createLinearGradient(0, 0, 0, 256);
            egr.addColorStop(0.0, '#101216'); egr.addColorStop(0.18, '#ffffff'); egr.addColorStop(0.28, '#262830');
            egr.addColorStop(0.46, '#d8dde6'); egr.addColorStop(0.50, '#09090b'); egr.addColorStop(1.0, '#050507');
            eg.fillStyle = egr; eg.fillRect(0, 0, 512, 256);
            eg.fillStyle = '#ffffff'; eg.fillRect(40, 28, 140, 26); eg.fillRect(280, 20, 170, 32);
            eg.fillStyle = 'rgba(255,255,255,0.65)'; eg.fillRect(90, 96, 320, 14);
            const envTex = new THREE.CanvasTexture(envC);
            envTex.mapping = THREE.EquirectangularReflectionMapping; envTex.encoding = THREE.sRGBEncoding;
            const pmrem = new THREE.PMREMGenerator(hRend), envRT = pmrem.fromEquirectangular(envTex);
            hScene.environment = envRT.texture; envTex.dispose(); pmrem.dispose();
            hCam.position.set(0, 0.25, 4.1); hCam.lookAt(0, -0.05, 0);
            hScene.add(new THREE.HemisphereLight(0xffffff, 0x08080a, 0.22));
            const l1 = new THREE.DirectionalLight(0xffffff, 0.65); l1.position.set(5, 8, 6); hScene.add(l1);
            const l2 = new THREE.DirectionalLight(0xdde8ff, 0.35); l2.position.set(-6, 4, -5); hScene.add(l2);
            const l3 = new THREE.DirectionalLight(0xffffff, 0.4); l3.position.set(0, 3, -8); hScene.add(l3);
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
            new THREE.GLTFLoader().load('/img/bmw_g82_m4_with_adro_kit_2022__www.vecarz.com/scene.gltf', gltf => {
              const m = gltf.scene;
              m.traverse(o => {
                if (o.isMesh && o.material) {
                  o.material.envMap = hScene.environment;
                  o.material.envMapIntensity = 1.35;
                  if (/PaintTNR/i.test(o.material.name || '')) {
                    o.material.color.setHex(0xe0101c); o.material.metalness = 0.55; o.material.roughness = 0.2;
                    if ('clearcoat' in o.material) { o.material.clearcoat = 1.0; o.material.clearcoatRoughness = 0.06; }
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
              hPivot.position.set(0, 0.08, 0);
              hPivot.rotation.y = Math.PI * 0.28; // Front-right 3/4 view
              fitHang(); hPivot.updateMatrixWorld(true); updateRopes(); hRend.render(hScene, hCam);
            });
          } catch {}
        }
        (function f() {
          if (!document.getElementById('hang-stage')) { if (io) io.disconnect(); if (hRend) hRend.dispose(); return; }
          if (vis && !document.hidden) {
            const px = cx, py = cy; cx += (tx - cx) * 0.09; cy += (ty - cy) * 0.09;
            vz += -0.05 * az - 0.06 * vz - (cy - py) * 0.05; az = cl(az + vz, -5, 5);
            vx += -0.05 * ax - 0.06 * vx + (cx - px) * 0.05; ax = cl(ax + vx, -3.5, 3.5);
            if (hPivot && hRend) {
              hPivot.rotation.y = Math.PI * 0.28 + (cy / 24) * 0.34;
              hPivot.rotation.x = (cx / 12) * 0.12 + (ax / 3.5) * 0.05;
              hPivot.rotation.z = -(az / 5) * 0.07;
              hPivot.updateMatrixWorld(true);
              if (hRopes.length) {
                const hookPos = new THREE.Vector3(0, 3.6, 0), upVec = new THREE.Vector3(0, 1, 0), tmpW = new THREE.Vector3(), tmpDir = new THREE.Vector3(), tmpMid = new THREE.Vector3();
                for (const { anchor, rope } of hRopes) {
                  anchor.getWorldPosition(tmpW);
                  tmpDir.subVectors(hookPos, tmpW);
                  const len = tmpDir.length();
                  tmpMid.addVectors(tmpW, hookPos).multiplyScalar(0.5);
                  rope.position.copy(tmpMid);
                  rope.scale.set(1, len, 1);
                  rope.quaternion.setFromUnitVectors(upVec, tmpDir.normalize());
                }
              }
              hRend.render(hScene, hCam);
            }
          }
          requestAnimationFrame(f);
        })();
      }
      const tsEl = document.getElementById('top-shot'), tsCv = document.getElementById('top-gl');
      if (tsEl && tsCv && window.THREE) {
        try {
          const tsRend = new THREE.WebGLRenderer({ canvas: tsCv, antialias: true, powerPreference: 'high-performance' });
          const reduceTs = window.matchMedia && matchMedia('(prefers-reduced-motion:reduce)').matches;
          tsRend.setPixelRatio(Math.min(devicePixelRatio || 1, 2));
          tsRend.outputEncoding = THREE.LinearEncoding;
          tsRend.toneMapping = THREE.ACESFilmicToneMapping;
          tsRend.toneMappingExposure = 0.72;
          tsRend.shadowMap.enabled = true; tsRend.shadowMap.type = THREE.PCFSoftShadowMap;
          const tsScene = new THREE.Scene();
          tsScene.background = new THREE.Color(0x8ea4ba);
          tsScene.fog = new THREE.Fog(0x7f95ab, 120, 480);
          const tsCam = new THREE.PerspectiveCamera(38, 1.6, 0.5, 2000);
          tsCam.up.set(0, 0, -1); tsCam.position.set(0, 19, 0); tsCam.lookAt(0, 0, 0);
          const cl = (x, a, b) => Math.min(b, Math.max(a, x));
          const ss = (a, b, t) => cl((t - a) / (b - a), 0, 1);
          const ez = x => x * x * (3 - 2 * x), eo = x => 1 - Math.pow(1 - x, 3), mix = (a, b, k) => a + (b - a) * k;
          (function () {
            const es = new THREE.Scene(), g = new THREE.SphereGeometry(40, 32, 24), pos = g.attributes.position, col = [];
            const stops = [[-1, [.1, .22, .07]], [0, [.92, .96, 1]], [.3, [.5, .7, 1]], [1, [.25, .5, .95]]];
            for (let i = 0; i < pos.count; i++) {
              let y = pos.getY(i) / 40, k = 0; while (k < stops.length - 2 && y > stops[k + 1][0]) k++;
              const a = stops[k], b = stops[k + 1], f = cl((y - a[0]) / (b[0] - a[0]), 0, 1);
              col.push(mix(a[1][0], b[1][0], f), mix(a[1][1], b[1][1], f), mix(a[1][2], b[1][2], f));
            }
            g.setAttribute('color', new THREE.Float32BufferAttribute(col, 3));
            es.add(new THREE.Mesh(g, new THREE.MeshBasicMaterial({ vertexColors: true, side: THREE.BackSide })));
            const w = new THREE.MeshBasicMaterial({ color: 0xffffff, side: THREE.DoubleSide });
            [[0, 25, 0, 18, 8], [-18, 12, 14, 10, 5], [16, 10, -12, 8, 4]].forEach(s => {
              const m = new THREE.Mesh(new THREE.PlaneGeometry(s[3], s[4]), w);
              m.position.set(s[0], s[1], s[2]); m.lookAt(0, 0, 0); es.add(m);
            });
            const pm = new THREE.PMREMGenerator(tsRend); tsScene.environment = pm.fromScene(es, 0.03).texture; pm.dispose();
          })();
          tsScene.add(new THREE.HemisphereLight(0x9eb8d6, 0x264b1a, 0.22));
          const sun = new THREE.DirectionalLight(0xffe4bd, 0.68); sun.position.set(-9, 13, 10); sun.castShadow = true;
          const smSz = window.innerWidth < 768 ? 1024 : 2048;
          sun.shadow.mapSize.set(smSz, smSz);
          const sc = sun.shadow.camera; sc.left = -17; sc.right = 17; sc.top = 12; sc.bottom = -12; sc.near = 1; sc.far = 50;
          sun.shadow.bias = -0.0004; sun.shadow.normalBias = 0.03; tsScene.add(sun);
          [[-5, 10, 8, 0xffffff], [5, 10, -8, 0xdfe6ff]].forEach(p => {
            const s = new THREE.SpotLight(p[3], 0.24, 40, 0.6, 0.8, 1);
            s.position.set(p[0], p[1], p[2]); s.target.position.set(0, 0, 0); tsScene.add(s, s.target);
          });
          const asphalt = () => {
            const c = document.createElement('canvas'); c.width = c.height = 512; const x = c.getContext('2d');
            x.fillStyle = '#2b2c30'; x.fillRect(0, 0, 512, 512);
            for (let i = 0; i < 16000; i++) { const v = 30 + Math.random() * 60 | 0; x.fillStyle = 'rgba(' + v + ',' + v + ',' + (v + 6) + ',' + Math.random() * 0.55 + ')'; x.fillRect(Math.random() * 512, Math.random() * 512, 1 + Math.random() * 2, 1 + Math.random() * 2); }
            x.strokeStyle = 'rgba(0,0,0,.4)'; for (let i = 0; i < 7; i++) { x.beginPath(); let px = Math.random() * 512, py = Math.random() * 512; x.moveTo(px, py); for (let j = 0; j < 9; j++) { px += Math.random() * 40 - 20; py += Math.random() * 40 - 20; x.lineTo(px, py); } x.stroke(); }
            const im = x.getImageData(0, 0, 512, 512), d = im.data;
            for (let q = 0; q < d.length; q += 4) { const nn = (Math.random() - 0.5) * 34; d[q] += nn; d[q + 1] += nn; d[q + 2] += nn; }
            x.putImageData(im, 0, 0); const t = new THREE.CanvasTexture(c); t.wrapS = t.wrapT = THREE.RepeatWrapping; t.repeat.set(100, 2); t.anisotropy = 8; return t;
          };
          const at = asphalt();
          const grass = () => {
            const c = document.createElement('canvas'); c.width = c.height = 1024; const x = c.getContext('2d');
            x.fillStyle = '#46822c'; x.fillRect(0, 0, 1024, 1024);
            for (let i = 0; i < 90; i++) { x.fillStyle = 'rgba(' + (40 + Math.random() * 60 | 0) + ',' + (90 + Math.random() * 50 | 0) + ',25,.16)'; x.beginPath(); x.arc(Math.random() * 1024, Math.random() * 1024, 25 + Math.random() * 80, 0, 6.3); x.fill(); }
            const cols = ['#2b6a1e', '#3f8a28', '#5aa233', '#78b83e', '#245c1a', '#8aa83a', '#356f22']; x.lineCap = 'round';
            cols.forEach((col, ci) => {
              x.strokeStyle = col; x.lineWidth = 1 + (ci % 3) * 0.5; x.globalAlpha = 0.7; x.beginPath();
              for (let k = 0; k < 5200; k++) {
                const px = Math.random() * 1024, py = Math.random() * 1024, len = 5 + Math.random() * 13, an = -1.57 + (Math.random() - 0.5) * 1.5;
                x.moveTo(px, py); x.quadraticCurveTo(px + Math.cos(an) * len * 0.4 + (Math.random() - 0.5) * 3, py + Math.sin(an) * len * 0.5, px + Math.cos(an) * len, py + Math.sin(an) * len);
              }
              x.stroke();
            });
            x.globalAlpha = 1; const im = x.getImageData(0, 0, 1024, 1024), d = im.data;
            for (let q = 0; q < d.length; q += 4) { const nn = (Math.random() - 0.5) * 36; d[q] += nn; d[q + 1] += nn * 1.1; d[q + 2] += nn * 0.7; }
            x.putImageData(im, 0, 0); const t = new THREE.CanvasTexture(c); t.wrapS = t.wrapT = THREE.RepeatWrapping; t.repeat.set(110, 110); t.anisotropy = 8; return t;
          };
          const nz = (x, z) => Math.sin(x * 0.011 + 1.7) * Math.cos(z * 0.013 + 0.3) * 0.5 + Math.sin(x * 0.027 - z * 0.021 + 2.1) * 0.3 + Math.sin(x * 0.061 + z * 0.05) * 0.15 + Math.cos(x * 0.113 - z * 0.097 + 0.7) * 0.08;
          const hfn = (x, z) => { const az = Math.abs(z), w = ez(ss(7.5, 18, az)), big = ez(ss(16, 110, az)) * (7 + 16 * (nz(x * 0.55 + 40, z * 0.5) * 0.5 + 0.5)), rip = ez(ss(6, 20, az)) * (0.3 * nz(x * 3.1 + 9, z * 3.1) + 0.15 * nz(x * 7.7, z * 7.7)); return w * (rip + big) - 0.03; };
          const tg = new THREE.PlaneGeometry(760, 760, 220, 220); tg.rotateX(-Math.PI / 2);
          (function () {
            const pos = tg.attributes.position, col = [];
            for (let i = 0; i < pos.count; i++) {
              const x = pos.getX(i), z = pos.getZ(i); pos.setY(i, hfn(x, z));
              const n1 = nz(x * 1.7 + 5, z * 1.7) * 0.5 + 0.5, n2 = nz(x * 0.9, z * 0.9 + 11) * 0.5 + 0.5;
              col.push(0.72 + 0.28 * n1, 0.8 + 0.2 * n1 - 0.06 * n2, 0.62 + 0.2 * n2);
            }
            tg.setAttribute('color', new THREE.Float32BufferAttribute(col, 3)); tg.computeVertexNormals();
          })();
          const gt = grass(), ground = new THREE.Mesh(tg, new THREE.MeshStandardMaterial({ color: 0xffffff, map: gt, bumpMap: gt, bumpScale: 0.9, vertexColors: true, roughness: 1, metalness: 0 }));
          ground.receiveShadow = true; tsScene.add(ground);
          (function () {
            const c = document.createElement('canvas'); c.width = 2048; c.height = 1024; const x = c.getContext('2d'), g = x.createLinearGradient(0, 0, 0, 1024);
            g.addColorStop(0, '#1f56a8'); g.addColorStop(0.3, '#4f8fdc'); g.addColorStop(0.46, '#b9d6f0'); g.addColorStop(0.5, '#dbe9f5'); g.addColorStop(1, '#c9dcee');
            x.fillStyle = g; x.fillRect(0, 0, 2048, 1024);
            const sg = x.createRadialGradient(1300, 330, 0, 1300, 330, 330);
            sg.addColorStop(0, 'rgba(255,246,222,.95)'); sg.addColorStop(0.12, 'rgba(255,240,205,.5)'); sg.addColorStop(1, 'rgba(255,240,205,0)');
            x.fillStyle = sg; x.fillRect(0, 0, 2048, 1024);
            const puff = (px, py, r, a, tone) => {
              const q = x.createRadialGradient(px, py, 0, px, py, r);
              q.addColorStop(0, 'rgba(' + tone + ',' + a + ')'); q.addColorStop(0.6, 'rgba(' + tone + ',' + a * 0.5 + ')'); q.addColorStop(1, 'rgba(' + tone + ',0)');
              x.save(); x.translate(px, py); x.scale(1, 0.5); x.translate(-px, -py); x.fillStyle = q; x.beginPath(); x.arc(px, py, r, 0, 6.3); x.fill(); x.restore();
            };
            for (let k = 0; k < 46; k++) {
              const cx2 = 80 + Math.random() * 1880, cy2 = 150 + Math.random() * 340, sz = 0.6 + Math.random() * 1.1;
              for (let j = 0; j < 26; j++) { const ox = (Math.random() - 0.5) * 210 * sz, oy = (Math.random() - 0.5) * 50 * sz, r = (26 + Math.random() * 50) * sz; puff(cx2 + ox, cy2 + oy + r * 0.18, r, 0.13, '150,168,196'); }
              for (let j = 0; j < 30; j++) { const ox = (Math.random() - 0.5) * 200 * sz, oy = (Math.random() - 0.5) * 46 * sz, r = (24 + Math.random() * 48) * sz; puff(cx2 + ox, cy2 + oy - r * 0.12, r, 0.32, '255,255,255'); }
            }
            const t = new THREE.CanvasTexture(c);
            const d = new THREE.Mesh(new THREE.SphereGeometry(900, 48, 32), new THREE.MeshBasicMaterial({ map: t, side: THREE.BackSide, fog: false, depthWrite: false }));
            d.renderOrder = -1; tsScene.add(d);
          })();
          const lane = new THREE.Mesh(new THREE.PlaneGeometry(500, 8.6), new THREE.MeshStandardMaterial({ color: 0xb4b4b4, map: at, bumpMap: at, bumpScale: 1.2, roughness: 0.88, polygonOffset: true, polygonOffsetFactor: -1, polygonOffsetUnits: -1 }));
          lane.rotation.x = -Math.PI / 2; lane.position.y = 0.002; lane.receiveShadow = true; tsScene.add(lane);
          const tsCar = new THREE.Group(); tsScene.add(tsCar);
          if (THREE.GLTFLoader) {
            new THREE.GLTFLoader().load('/img/bmw_g82_m4_with_adro_kit_2022__www.vecarz.com/scene.gltf', gltf => {
              const m = gltf.scene;
              m.traverse(o => {
                if (o.isMesh) {
                  o.castShadow = o.receiveShadow = true;
                  if (o.material) {
                    o.material.envMap = tsScene.environment;
                    if (/PaintTNR/i.test(o.material.name || '')) {
                      o.material.color.setHex(0xe0101c); o.material.metalness = 0.55; o.material.roughness = 0.2;
                      if ('clearcoat' in o.material) { o.material.clearcoat = 1.0; o.material.clearcoatRoughness = 0.06; }
                    }
                  }
                }
              });
              const b = new THREE.Box3().setFromObject(m), sz = new THREE.Vector3(), ct = new THREE.Vector3();
              b.getSize(sz); b.getCenter(ct);
              const s = 4.6 / Math.max(sz.x, sz.y, sz.z || 1);
              m.scale.setScalar(s); m.rotation.y = Math.PI / 2;
              m.position.set(-ct.z * s, -b.min.y * s, ct.x * s);
              tsCar.add(m);
            });
          }
          let T = 0, prevX = -17, prevV = 0, pitch = 0, last = performance.now(), tsVis = false, started = false;
          const LOOP = 6.4;
          const MODES = [
            { f: T => { const x = Math.sin(T * 0.23) * 1.1, z = Math.sin(T * 0.17 + 1) * 0.7, h = 19 + Math.sin(T * 0.13) * 0.7; return { p: [x, h, z + 1.2], l: [x * 0.55, 0, z * 0.55], fov: 38, up: [0, 0, -1] }; } },
            { f: T => { const a = T * 0.4; return { p: [Math.sin(a) * 11, 8, Math.cos(a) * 11], l: [0, 0.3, 0], fov: 40, up: [0, 1, 0] }; } },
            { f: T => { const k = Math.sin(T * 0.3) * 0.5; return { p: [7 + k, 1.2, 3.6 + k * 0.5], l: [0, 0.5, 0], fov: 52, up: [0, 1, 0] }; } },
            { f: (T, t, cx) => { const tx = cl(cx, -6, 6); return { p: [tx * 0.9, 2.4, 9.5], l: [tx, 0.6, 0], fov: 36, up: [0, 1, 0] }; } },
            { f: (T, t, cx) => { const k = Math.sin(T * 0.5) * 0.25; return { p: [cx + 2.9 + k, 0.9, 3.3 + k], l: [cx + 1.7, 0.3, 0.95], fov: 34, up: [0, 1, 0] }; } },
            { f: T => { const h = 3 + 7 * (0.5 + 0.5 * Math.sin(T * 0.35 - 1.2)); return { p: [Math.sin(T * 0.2) * 5, h + 1, 9 - h * 0.35], l: [0, 0.4, 0], fov: 40, up: [0, 1, 0] }; } },
            { f: T => ({ p: [Math.sin(T * 0.5) * 8, 2.2, 7.5], l: [0, 0.5, 0], fov: 42, up: [0, 1, 0] }) },
            { f: T => { const d = 6 + 5 * (0.5 + 0.5 * Math.sin(T * 0.6)); return { p: [d * 0.5, d * 0.32, d * 0.8], l: [0, 0.5, 0], fov: 2 * Math.atan(2.6 / d) * 57.2958, up: [0, 1, 0] }; } }
          ];
          const curP = new THREE.Vector3(0, 19, 1.2), curL = new THREE.Vector3(), curUp = new THREE.Vector3(0, 0, -1), tV = new THREE.Vector3();
          let curFov = 38, post = null;
          try {
            if (tsRend.capabilities.isWebGL2 || tsRend.extensions.get('WEBGL_depth_texture')) {
              const rt = new THREE.WebGLRenderTarget(8, 8, { minFilter: THREE.LinearFilter, magFilter: THREE.LinearFilter, format: THREE.RGBAFormat });
              rt.depthTexture = new THREE.DepthTexture(8, 8); rt.depthTexture.type = THREE.UnsignedIntType;
              const mat = new THREE.ShaderMaterial({
                depthTest: false, depthWrite: false,
                uniforms: { tColor: { value: null }, tDepth: { value: null }, texel: { value: new THREE.Vector2(1 / 800, 1 / 500) }, cameraNear: { value: 0.5 }, cameraFar: { value: 2000 }, focus: { value: 20 }, range: { value: 12 }, maxR: { value: 9 }, projInv: { value: new THREE.Matrix4() }, camWorld: { value: new THREE.Matrix4() }, mistColor: { value: new THREE.Vector3(0.48, 0.56, 0.65) } },
                vertexShader: 'varying vec2 vUv;void main(){vUv=uv;gl_Position=vec4(position.xy,0.,1.);}',
                fragmentShader: 'uniform sampler2D tColor,tDepth;uniform vec2 texel;uniform float cameraNear,cameraFar,focus,range,maxR;uniform mat4 projInv,camWorld;uniform vec3 mistColor;varying vec2 vUv;float viewZ(float d){float z=d*2.-1.;return (2.*cameraNear*cameraFar)/(cameraFar+cameraNear-z*(cameraFar-cameraNear));}float coc(vec2 uv){float d=texture2D(tDepth,uv).x;float z=d>=.9999?cameraFar:viewZ(d);float c=smoothstep(0.,1.,(z-focus-range)/(range*2.));float e=smoothstep(.45,1.05,length((uv-.5)*vec2(1.5,1.)));return max(c,e*.3);}void main(){vec3 col=texture2D(tColor,vUv).rgb;float c0=coc(vUv);vec3 acc=(col+texture2D(tColor,vUv+vec2(.6,.6)*texel).rgb+texture2D(tColor,vUv+vec2(-.6,.6)*texel).rgb+texture2D(tColor,vUv+vec2(.6,-.6)*texel).rgb+texture2D(tColor,vUv+vec2(-.6,-.6)*texel).rgb)/5.;if(c0>.01){acc=vec3(0.);float ws=0.;for(int i=0;i<28;i++){float fi=float(i);float r=sqrt((fi+.5)/28.);float a=fi*2.39996;vec2 uv=vUv+vec2(cos(a),sin(a))*r*c0*maxR*texel;float cs=coc(uv);float w=.12+cs;acc+=texture2D(tColor,uv).rgb*w;ws+=w;}acc/=ws;}float d=texture2D(tDepth,vUv).x;vec4 v=projInv*vec4(vUv*2.-1.,d*2.-1.,1.);v/=v.w;vec3 wp=(camWorld*v).xyz;vec3 cp=camWorld[3].xyz;vec3 dir=normalize(wp-cp);float dist=length(wp-cp);float ground=(1.-exp(-dist*.006))*exp(-max(wp.y,0.)*.12);float hor=d>=.9999?exp(-abs(dir.y)*6.)*.6:0.;float m=clamp(ground*.9+hor,0.,.88);acc=mix(acc,mistColor,m);gl_FragColor=vec4(acc,1.);}'
              });
              const quad = new THREE.Mesh(new THREE.PlaneGeometry(2, 2), mat); quad.frustumCulled = false;
              const ps = new THREE.Scene(); ps.add(quad);
              post = { rt, mat, scene: ps, cam: new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1) };
            }
          } catch { post = null; }
          const fwd = new THREE.Vector3(), tmpV = new THREE.Vector3(), camRight = new THREE.Vector3();
          let tsMx = 0, tsMy = 0, tsTx = 0, tsTy = 0, tsGyro = false, tsBaseB = null, tsBaseG = null;
          tsEl.addEventListener('pointermove', e => {
            if (tsGyro || e.pointerType === 'touch') return;
            const r = tsEl.getBoundingClientRect();
            tsTx = cl(((e.clientX - r.left) / r.width - 0.5) * 2, -1, 1);
            tsTy = cl(((e.clientY - r.top) / r.height - 0.5) * 2, -1, 1);
          }, { passive: true });
          tsEl.addEventListener('pointerleave', () => { if (!tsGyro) { tsTx = 0; tsTy = 0; } });
          const startTsTilt = () => window.addEventListener('deviceorientation', e => {
            if (e.gamma == null || e.beta == null) return;
            tsGyro = true;
            if (tsBaseB === null) { tsBaseB = e.beta; tsBaseG = e.gamma; }
            tsTx = cl((e.gamma - tsBaseG) / 30, -1, 1);
            tsTy = cl((e.beta - tsBaseB) / 30, -1, 1);
          }, { passive: true });
          if (window.DeviceOrientationEvent && typeof DeviceOrientationEvent.requestPermission === 'function') {
            tsEl.addEventListener('touchstart', () => {
              DeviceOrientationEvent.requestPermission().then(p => { if (p === 'granted') startTsTilt(); }).catch(() => {});
            }, { once: true, passive: true });
          } else if ('DeviceOrientationEvent' in window) startTsTilt();
          const updateTs = (t, dt, Tcam) => {
            const carX = -17 * (1 - eo(ss(0, 2.4, t)));
            const v = dt > 0 ? (carX - prevX) / dt : 0, acc = dt > 0 ? (v - prevV) / dt : 0; prevX = carX; prevV = v;
            pitch = mix(pitch, cl(acc * 0.0016, -0.035, 0.035), 0.15);
            tsCar.position.set(carX, 0, 0); tsCar.rotation.z = pitch;
            tsMx += (tsTx - tsMx) * 0.08; tsMy += (tsTy - tsMy) * 0.08;
            const nM = MODES.length, m = MODES[((Math.floor(Tcam / LOOP) % nM) + nM) % nM], r = m.f(Tcam, t, carX), k = dt > 0 ? 1 - Math.exp(-dt * 4) : 1;
            curP.lerp(tV.set(r.p[0], r.p[1], r.p[2]), k); curL.lerp(tV.set(r.l[0], r.l[1], r.l[2]), k);
            curUp.lerp(tV.set(r.up[0], r.up[1], r.up[2]), k).normalize(); curFov = mix(curFov, r.fov, k);
            tsCam.up.copy(curUp); tsCam.position.copy(curP); tsCam.lookAt(curL);
            tsCam.getWorldDirection(fwd); camRight.crossVectors(fwd, curUp).normalize();
            tsCam.position.addScaledVector(camRight, tsMx * 2.2).addScaledVector(curUp, -tsMy * 1.1);
            tsCam.lookAt(curL);
            if (Math.abs(tsCam.fov - curFov) > 0.01) { tsCam.fov = curFov; tsCam.updateProjectionMatrix(); }
          };
          const drawTs = () => {
            if (!post) { tsRend.render(tsScene, tsCam); return; }
            tsRend.setRenderTarget(post.rt); tsRend.render(tsScene, tsCam); tsRend.setRenderTarget(null);
            const u = post.mat.uniforms; tsCam.updateMatrixWorld(); tsCam.getWorldDirection(fwd);
            tmpV.set(tsCar.position.x, 0.3, 0).sub(tsCam.position); const f = Math.max(tmpV.dot(fwd), 4);
            u.tColor.value = post.rt.texture; u.tDepth.value = post.rt.depthTexture;
            u.projInv.value.copy(tsCam.projectionMatrixInverse); u.camWorld.value.copy(tsCam.matrixWorld);
            u.cameraNear.value = tsCam.near; u.cameraFar.value = tsCam.far; u.focus.value = f; u.range.value = Math.max(6, f * 0.7);
            tsRend.render(post.scene, post.cam);
          };
          const resizeTs = () => {
            if (!document.getElementById('top-shot')) return;
            const w = tsEl.clientWidth, h = tsEl.clientHeight; if (!w || !h) return;
            tsRend.setSize(w, h, false); tsCam.aspect = w / h; tsCam.updateProjectionMatrix();
            if (post) {
              const k = tsRend.getPixelRatio() >= 2 ? 1.25 : 1.5, sw = Math.max(2, Math.round(w * tsRend.getPixelRatio() * k)), sh = Math.max(2, Math.round(h * tsRend.getPixelRatio() * k));
              post.rt.setSize(sw, sh); post.mat.uniforms.texel.value.set(1 / sw, 1 / sh); post.mat.uniforms.maxR.value = Math.max(5, sh / 55);
            }
          };
          const tsIo = window.IntersectionObserver ? new IntersectionObserver(es => {
            tsVis = es[0].isIntersecting;
            if (tsVis && !started) { started = true; last = performance.now(); }
          }, { rootMargin: '120px' }) : null;
          if (tsIo) tsIo.observe(tsEl); else tsVis = true;
          window.addEventListener('resize', resizeTs); resizeTs();
          if (reduceTs) { updateTs(6, 0, 0); drawTs(); }
          else (function tsFrame(now) {
            if (!document.getElementById('top-shot')) {
              if (tsIo) tsIo.disconnect(); window.removeEventListener('resize', resizeTs);
              if (post) post.rt.dispose(); tsRend.dispose(); return;
            }
            const dt = Math.max(0, Math.min((now - last) / 1000, 0.05)); last = now;
            if (tsVis && !document.hidden) { T += dt; updateTs(T, dt, T); drawTs(); }
            requestAnimationFrame(tsFrame);
          })(performance.now());
        } catch {}
      }
    },
    shop: async (cat, q, rare) => {
      const l = await api('/products?' + new URLSearchParams({ ...(cat ? { category: cat } : {}), ...(q ? { q } : {}), ...(rare ? { limited: 1 } : {}) }));
      app.innerHTML = `<section class="bokeh-wrap full" id="bokeh-shop"><canvas class="bokeh-canvas" id="bokeh-sc"></canvas><div class="bokeh-grid"></div><div class="bokeh-vig"></div><div class="bokeh-inner pg"><h2 class="pg-title">${esc(rare ? 'Rare finds' : cat || (q ? '“' + q + '”' : 'Shop'))}</h2><form id="sf" style="display:flex;gap:10px;max-width:420px;margin-bottom:20px"><input name="q" placeholder="Search cars" value="${esc(q || '')}"><button class="btn">Go</button></form><div class="pg-tabs" role="tablist" aria-label="Collections"><a href="#/shop" role="tab" aria-selected="${!cat}" class="pg-tab${!cat ? ' on' : ''}">All</a>${CATS.map(c => `<a role="tab" aria-selected="${c === cat}" class="pg-tab${c === cat ? ' on' : ''}" href="#/shop/${encodeURIComponent(c)}">${c}</a>`).join('')}</div><div class="pg-grid">${l.map(card).join('')}</div>${!l.length ? '<p class="pg-note">No cars in this collection yet.</p>' : ''}</div></section>`;
      bokeh('bokeh-shop', 'bokeh-sc');
      document.getElementById('sf').onsubmit = e => { e.preventDefault(); location.hash = '#/shop?q=' + encodeURIComponent(e.target.q.value); };
    },
    p: async id => {
      const [p, revs] = await Promise.all([api('/products/' + id), api('/products/' + id + '/reviews')]);
      A.cache[id] = p;
      const w = user && user.wishlist.map(String).includes(id);
      const avg = revs.length ? (revs.reduce((a, r) => a + r.rating, 0) / revs.length).toFixed(1) : null;
      const specs = [p.sku && 'SKU ' + p.sku, p.material, p.ageRating && 'Age ' + p.ageRating].filter(Boolean).join(' · ');
      app.innerHTML = `<section class="bokeh-wrap full" id="bokeh-prod"><canvas class="bokeh-canvas" id="bokeh-pc"></canvas><div class="bokeh-grid"></div><div class="bokeh-vig"></div><div class="bokeh-inner"><p style="margin:0 0 20px"><a class="btn o" href="#/shop" onclick="if(history.length>1){history.back();return false}" style="padding:8px 16px;font-size:13px">← Back</a></p><div class="pd"><div class="img" style="aspect-ratio:1">${p.image ? `<img src="${esc(p.image)}" alt="${esc(p.name)}">` : '<span style="color:' + esc(p.color || '#999') + '">●</span>'}</div><div><p class="muted">${esc(p.category)}${p.limited ? ' · <span class="tag">Limited edition</span>' : ''}</p><h1 style="font-size:44px">${esc(p.name)}</h1><p>${esc(p.brand)} · Scale ${esc(p.scale)}${avg ? ` · ★ ${avg} (${revs.length})` : ''}</p>${specs ? `<p class="muted">${esc(specs)}</p>` : ''}<h2 style="margin:0 0 6px">${inr(p.price)}</h2><p class="muted">${stock(p)}</p><p>${esc(p.description)}</p><p class="muted" style="font-size:12px">Note: Images are only for representation purposes and are not real; colours are subject to change.</p><div class="row" style="border:0;padding:0"><input class="q" id="qt" type="number" min="1" max="10" value="1"><button class="btn" ${p.stock < 1 ? 'disabled' : ''} onclick="A.add('${id}',+qt.value);location.hash='#/cart'">Add to cart</button><button class="btn o" onclick="A.wish('${id}')">${w ? '♥ Saved' : '♡ Wishlist'}</button></div><p class="muted">Free shipping over ₹2,999, otherwise ₹99. 7-day returns on unopened boxes.</p></div></div><h2>Reviews (${revs.length})</h2>${revs.map(r => `<div class="row"><div><b>${esc(r.name)}</b> ${'★'.repeat(r.rating)}${'☆'.repeat(5 - r.rating)}${r.verified ? ' <span class="tag">Verified</span>' : ''}<br><span class="muted">${esc(r.comment)}</span></div><span class="muted">${new Date(r.createdAt).toLocaleDateString('en-IN')}</span></div>`).join('') || '<p class="muted">No reviews yet.</p>'}<div id="rv-box"></div></div></section>`;
      bokeh('bokeh-prod', 'bokeh-pc', true);
      if (user) {
        document.getElementById('rv-box').innerHTML = `<form id="rvf"><label>Rating<select name="rating"><option value="5">5 ★</option><option value="4">4 ★</option><option value="3">3 ★</option><option value="2">2 ★</option><option value="1">1 ★</option></select></label>${inp('comment', 'Your review', 'text', '', 'required')}<p class="err" id="err"></p><button class="btn">Post review</button></form>`;
        document.getElementById('rvf').onsubmit = async e => { e.preventDefault(); try { await api('/products/' + id + '/reviews', 'POST', Object.fromEntries(new FormData(e.target))); route(); } catch (x) { document.getElementById('err').textContent = x.message; } };
      }
    },
    cart: async () => { if (code && !cp) try { cp = await api('/coupon', 'POST', { code }); } catch { code = ''; } const t = totals(); app.innerHTML = `<h1>Cart</h1>${cart.map(c => `<div class="row"><span>${esc(c.name)}</span><span>${inr(c.price)}</span><input class="q" type="number" min="1" max="10" value="${c.qty}" onchange="A.qty('${c.id}',this.value)"><a href="#" onclick="A.del('${c.id}');return false">Remove</a></div>`).join('') || '<p class="muted">Your cart is empty.</p>'}${cart.length ? `<div class="row"><input id="cpn" placeholder="Discount code" value="${esc(code)}"><button class="btn o" onclick="A.coupon()">Apply</button></div><p>Subtotal ${inr(t.sub)}<br>${t.d ? 'Discount −' + inr(t.d) + '<br>' : ''}Shipping ${t.sh ? inr(t.sh) : 'Free'}</p><h2 style="margin:0 0 20px">Total ${inr(t.t)}</h2><a class="btn" href="#/checkout">Checkout</a>` : ''}`; },
    checkout: async () => { if (!user) return (location.hash = '#/login'); if (!cart.length) return (location.hash = '#/cart'); const a = user.address || {}; app.innerHTML = '<h1>Checkout</h1>'; form('ck', inp('name', 'Full name', 'text', a.name || user.name, 'required') + inp('phone', 'Mobile (10 digits)', 'tel', a.phone, 'required pattern="[6-9][0-9]{9}"') + inp('line1', 'Address', 'text', a.line1, 'required') + inp('city', 'City', 'text', a.city, 'required') + inp('state', 'State', 'text', a.state, 'required') + inp('pincode', 'PIN code', 'text', a.pincode, 'required pattern="[1-9][0-9]{5}"') + '<p class="muted">Standard delivery · pay by UPI, card, netbanking or wallet via Razorpay · Total ' + inr(totals().t) + '</p>', 'Pay securely', async d => {
      if (!window.Razorpay) await new Promise((ok, no) => { const s = document.createElement('script'); s.src = 'https://checkout.razorpay.com/v1/checkout.js'; s.onload = ok; s.onerror = () => no(new Error('Could not load Razorpay')); document.body.appendChild(s); });
      const o = await api('/orders', 'POST', { items: cart, code, address: d });
      new Razorpay({ key: o.key, amount: o.amount, currency: 'INR', name: 'Pit Stop', order_id: o.rzp, prefill: { name: d.name, contact: d.phone, email: user.email }, theme: { color: '#111111' }, handler: async r => { try { await api('/orders/verify', 'POST', { orderId: o.orderId, ...r }); cart = []; save(); location.hash = '#/order/' + o.orderId; } catch (x) { document.getElementById('err').textContent = x.message; } } }).open(); }); },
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
    account: async () => { if (!user) return (location.hash = '#/login'); const o = await api('/orders/mine'), a = user.address || {}; app.innerHTML = `<h1>Hello, ${esc(user.name.split(' ')[0])}</h1><p><a href="#" onclick="A.logout();return false">Log out</a>${user.role === 'admin' ? ' · <a href="#/admin">Admin dashboard</a>' : ''}</p><h2>Orders</h2>${o.map(x => `<div class="row"><a href="#/order/${x._id}">#${x._id.slice(-6).toUpperCase()}</a><span>${new Date(x.createdAt).toLocaleDateString('en-IN')}</span><span>${inr(x.total)}</span>${steps(x.status)}</div>`).join('') || '<p class="muted">No orders yet.</p>'}<h2>Profile & saved address</h2>`; form('af', inp('name', 'Name', 'text', user.name) + ['phone', 'line1', 'city', 'state', 'pincode'].map(k => inp(k, k, 'text', a[k])).join(''), 'Save', async d => { const { name, ...address } = d; user = await api('/me', 'PUT', { name, address: { name, ...address } }); document.getElementById('err').textContent = 'Saved'; }); },
    order: async id => {
      const o = await api('/orders/' + id);
      app.innerHTML = `<h1>Order #${id.slice(-6).toUpperCase()}</h1><p>${o.paid ? 'Payment received. Thank you!' : 'Awaiting payment'}</p>${steps(o.status)}${o.trackingId ? `<p>Courier: <b>${esc(o.courier || 'Partner')}</b> · Tracking ID: <b>${esc(o.trackingId)}</b>${o.trackingUrl ? ` · <a href="${esc(o.trackingUrl)}" target="_blank" rel="noopener">Track</a>` : ''}</p>` : ''}${o.items.map(i => `<div class="row"><span>${esc(i.name)}</span><span>${i.qty} × ${inr(i.price)}</span></div>`).join('')}<p>Ships to ${esc(o.address.name)}, ${esc(o.address.line1)}, ${esc(o.address.city)}, ${esc(o.address.state)} ${esc(o.address.pincode)}</p><h2>Total ${inr(o.total)}</h2>`;
      if (o.paid && o.status !== 'cancelled') {
        app.insertAdjacentHTML('beforeend', '<h2>Request return / issue</h2>');
        form('retf', inp('reason', 'Reason (damaged / wrong item / other)', 'text', '', 'required') + inp('details', 'Details', 'text', ''), 'Submit return request', async d => { await api('/returns', 'POST', { orderId: id, ...d }); document.getElementById('err').textContent = 'Return request submitted.'; });
      }
    },
    wish: async () => { if (!user) return (location.hash = '#/login'); const l = user.wishlist.length ? await api('/products?ids=' + user.wishlist.join(',')) : []; app.innerHTML = `<h1>Wishlist</h1><div class="grid">${l.map(card).join('') || '<p class="muted">Nothing saved yet.</p>'}</div>`; },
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
      app.innerHTML = `<h1>Admin</h1>
      <div class="adm-stats">
        <div class="adm-stat"><small>Revenue</small><b>${inr(d.revenue)}</b></div>
        <div class="adm-stat"><small>Orders</small><b>${d.orders.length}</b></div>
        <div class="adm-stat"><small>Products</small><b>${ps.length}</b></div>
        <div class="adm-stat"><small>Low Stock</small><b style="${lowStock ? 'color:#ff5c5c' : ''}">${lowStock}</b></div>
        <div class="adm-stat"><small>Open Returns</small><b>${openRet}</b></div>
        <div class="adm-stat"><small>Customers</small><b>${d.customers.length}</b></div>
      </div>
      <div class="adm-tabs">${tabs.map(([id, lbl]) => `<button type="button" class="adm-tab${tab === id ? ' on' : ''}" onclick="A.setTab('${id}')">${lbl}</button>`).join('')}</div>
      <div id="adm-body"></div>`;
      const body = document.getElementById('adm-body');
      if (tab === 'products') {
        const showForm = A.showForm || !!e._id;
        body.innerHTML = `<div class="adm-bar"><input id="adm-q" placeholder="Search products by name, brand or SKU…" value="${esc(A.q || '')}"><button type="button" class="btn" onclick="A.toggleForm(${!showForm})">${showForm ? 'Close form' : '+ Add product'}</button></div>`
          + (showForm ? `<div class="adm-panel"><h2 style="margin:0 0 14px">${e._id ? 'Edit product' : 'Add new product'}</h2><form id="pf" class="adm-form">${inp('name', 'Name', 'text', e.name, 'required') + inp('brand', 'Brand', 'text', e.brand) + inp('sku', 'SKU', 'text', e.sku)}<label>Category<select name="category">${CATS.map(c => `<option ${c === e.category ? 'selected' : ''}>${c}</option>`).join('')}</select></label><label>Scale<select name="scale">${['1:18', '1:24', '1:43', '1:64'].map(c => `<option ${c === e.scale ? 'selected' : ''}>${c}</option>`).join('')}</select></label>${inp('price', 'Price (₹)', 'number', e.price, 'required min="1"') + inp('stock', 'Stock', 'number', e.stock, 'required min="0"') + inp('material', 'Material', 'text', e.material) + inp('ageRating', 'Age rating', 'text', e.ageRating) + inp('color', 'Colour', 'color', e.color || '#111111')}<label class="full">Image URL<input name="image" type="text" value="${esc(e.image || '')}"></label><label class="full">Description<input name="description" type="text" value="${esc(e.description || '')}"></label><div class="full adm-checks"><label style="display:flex;align-items:center;gap:8px"><input type="checkbox" name="limited" style="width:auto" ${e.limited ? 'checked' : ''}> Limited edition</label><label style="display:flex;align-items:center;gap:8px"><input type="checkbox" name="isActive" style="width:auto" ${e.isActive !== false ? 'checked' : ''}> Active in store</label></div><p class="err full" id="err" style="margin:0"></p><div class="full" style="display:flex;gap:10px;flex-wrap:wrap"><button class="btn">${e._id ? 'Update product' : 'Save product'}</button><button type="button" class="btn o" onclick="A.toggleForm(false)">Cancel</button></div></form></div>` : '')
          + `<div id="adm-plist"></div>`;
        if (showForm) {
          document.getElementById('pf').onsubmit = async ev => {
            ev.preventDefault();
            try {
              const f = Object.fromEntries(new FormData(ev.target));
              const b = { ...f, price: +f.price, stock: +f.stock, limited: !!f.limited, isActive: !!f.isActive };
              await api(e._id ? '/products/' + e._id : '/products', e._id ? 'PUT' : 'POST', b);
              A.edit = null; A.showForm = false; route();
            } catch (x) { document.getElementById('err').textContent = x.message; }
          };
        }
        const renderP = () => {
          const ql = (A.q || '').trim().toLowerCase();
          const list = ql ? ps.filter(p => (p.name + ' ' + (p.brand || '') + ' ' + (p.sku || '')).toLowerCase().includes(ql)) : ps;
          document.getElementById('adm-plist').innerHTML = list.map(p => `<div class="adm-card"><div class="adm-card-main"><b>${esc(p.name)}</b>${p.sku ? ` <small class="muted">(${esc(p.sku)})</small>` : ''}${p.isActive === false ? ' <span class="adm-pill low">Hidden</span>' : ''}<div class="muted" style="font-size:13px">${esc(p.brand)} · ${esc(p.category)} · ${esc(p.scale)}</div></div><div class="adm-card-actions"><b>${inr(p.price)}</b><span class="adm-pill${p.stock < 4 ? ' low' : ''}">Stock: ${p.stock}</span><button type="button" class="btn o" style="padding:6px 12px;font-size:13px" onclick="A.editp('${p._id}')">Edit</button><button type="button" class="btn o" style="padding:6px 12px;font-size:13px;border-color:#522;color:#ff6b6b" onclick="A.delp('${p._id}')">Delete</button></div></div>`).join('') || '<p class="muted">No matching products.</p>';
        };
        renderP();
        document.getElementById('adm-q').oninput = ev => { A.q = ev.target.value; renderP(); };
      } else if (tab === 'orders') {
        body.innerHTML = d.orders.map(o => `<div class="adm-card"><div class="adm-card-main"><a href="#/order/${o._id}"><b>#${o._id.slice(-6).toUpperCase()}</b></a> · ${esc(o.user && o.user.name)} · <b>${inr(o.total)}</b><div class="muted" style="font-size:12px">${new Date(o.createdAt).toLocaleDateString('en-IN')}</div></div><div class="adm-card-actions"><form onsubmit="event.preventDefault();A.track('${o._id}',this)" class="adm-track"><input name="courier" placeholder="Courier" value="${esc(o.courier || '')}"><input name="trackingId" placeholder="Tracking ID" value="${esc(o.trackingId || '')}"><button class="btn o" style="padding:8px 14px">Save</button></form><select style="width:auto" onchange="A.status('${o._id}',this.value)">${[...STEPS, 'cancelled'].map(s => `<option ${s === o.status ? 'selected' : ''}>${s}</option>`).join('')}</select></div></div>`).join('') || '<p class="muted">No orders yet.</p>';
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
<strong>Email:</strong> hello@pitstop.example<br>
<strong>Business Address:</strong> [REGISTERED / PRINCIPAL BUSINESS ADDRESS]<br>
<strong>Grievance Contact:</strong> [NAME OR DESIGNATED CONTACT]<br>
<strong>Contact Number:</strong> [BUSINESS PHONE NUMBER]</p>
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
<p>We offer miniature cars, die-cast models, automotive collectibles, and related products through our online store.</p>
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
<h2>9. Collectible Items and Limited Editions</h2>
<p>Certain products may be classified as limited editions, exclusive releases, or collectible models.</p>
<p>Availability of such products may be restricted by manufacturer production quantities or supplier availability.</p>
<p>We do not guarantee future availability or continued production of any particular collectible model.</p>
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
<strong>Legal Business Name:</strong> [REGISTERED LEGAL NAME, IF DIFFERENT]<br>
<strong>Email:</strong> hello@pitstop.example<br>
<strong>Contact Number:</strong> [BUSINESS PHONE NUMBER]<br>
<strong>Business Address:</strong> [PRINCIPAL BUSINESS ADDRESS]<br>
<strong>Grievance Officer:</strong> [NAME / DESIGNATED PERSON]<br>
<strong>Grievance Email:</strong> [GRIEVANCE EMAIL]</p>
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
<p><strong>What is Pit Stop?</strong><br>Pit Stop is an online destination for miniature car enthusiasts and collectors. We bring together a curated selection of die-cast models, miniature vehicles, automotive legends, and collectible editions.</p>
<p><strong>Are these real cars or miniature models?</strong><br>All products listed in our store are miniature models or collectibles unless explicitly mentioned otherwise. Product descriptions specify the scale, dimensions, materials, and other relevant details.</p>
<p><strong>Who are your products suitable for?</strong><br>Our collection is intended for automotive enthusiasts, hobbyists, and collectors. Please check the age recommendations and manufacturer safety information before purchasing products for children.</p>
<p><strong>Do you sell original branded miniature cars?</strong><br>We aim to source products from genuine manufacturers and authorized or reliable suppliers. Brand and manufacturer details are provided wherever available.</p>
<h2>02. Products &amp; Collections</h2>
<p><strong>What does 1:18, 1:24, 1:43, or 1:64 scale mean?</strong><br>Scale represents the size of a miniature model compared with its real-life vehicle. For example, a 1:64 model is approximately 64 times smaller than the actual car.</p>
<p><strong>Are all models made of metal?</strong><br>Not necessarily. Materials vary by manufacturer and model. Products may include die-cast metal, plastic components, rubber tyres, and other materials. Please refer to individual product descriptions.</p>
<p><strong>Do the miniature cars have opening doors, bonnets, or working features?</strong><br>Features vary depending on the model. Some collectibles include opening doors, detailed interiors, steering, or other interactive features. Available features are mentioned in the product specifications.</p>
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
<p><strong>Are miniature cars suitable for children?</strong><br>Some models are designed primarily as collectibles and may contain small parts. Always check the manufacturer's recommended age and safety information before purchasing.</p>
<p><strong>How should I maintain my collection?</strong><br>Keep your models away from excessive dust, moisture, direct sunlight, and extreme temperatures. Use a soft microfiber cloth for gentle cleaning and consider display cases to protect valuable collectibles.</p>
<p><strong>Do you offer gift purchases?</strong><br>Gift options may be available depending on the product and checkout configuration. Please check the individual product page or contact our team for assistance.</p>
<p><strong>Can I suggest a model for your collection?</strong><br>Absolutely. We welcome suggestions from collectors and enthusiasts. Share your preferred make, model, and scale through our contact channels.</p>
<hr style="border:0;border-top:1px solid #eee;margin:32px 0">
<p><strong>Still have questions?</strong></p>
<p>We are always happy to help you find the right addition to your collection.</p>
<p>Contact us at: <a href="mailto:hello@pitstop.example">hello@pitstop.example</a></p>
<p><strong>Pit Stop</strong> — Small Scale. Serious Passion.</p>
</article>`;
        return;
      }
      if (pg === 'shipping') {
        app.innerHTML = `<article style="max-width:740px;line-height:1.7">
<h1>Shipping &amp; Delivery Policy</h1>
<p><strong>Last Updated: 2 December 2026</strong></p>
<p>At <strong>Pit Stop</strong>, we want every collectible to reach its new home safely. We work with reliable shipping and logistics partners to ensure your miniature cars and collectibles are packed, dispatched, and delivered with care.</p>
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
<p>We understand that collectible models deserve careful handling.</p>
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
<p>Once an order has been dispatched, cancellation may no longer be possible through the standard cancellation process. Customers may instead need to follow the applicable return procedure.</p>
<p>Refunds for eligible cancellations, returns, and delivery-related issues will be processed in accordance with our Return &amp; Refund Policy and applicable laws.</p>
<p>Any applicable shipping fee treatment will be communicated in accordance with the relevant policy and legal requirements.</p>
<h2>13. Contact Us</h2>
<p>If you have questions regarding shipping, delivery, tracking, or a specific order, please contact our support team.</p>
<p><strong>Brand Name:</strong> Pit Stop<br>
<strong>Email:</strong> hello@pitstop.example<br>
<strong>Contact Number:</strong> [BUSINESS PHONE NUMBER]<br>
<strong>Business Address:</strong> [BUSINESS ADDRESS]<br>
<strong>Support Hours:</strong> [WORKING DAYS AND HOURS]</p>
<p>We appreciate your patience and trust. Every collectible deserves a safe journey home.</p>
<p><strong>Pit Stop — Small Scale. Serious Passion.</strong></p>
</article>`;
        return;
      }
      const T = { contact: 'Write to hello@pitstop.example or send a message below. We reply within one working day.' };
      app.innerHTML = `<h1 style="text-transform:capitalize">${esc(pg)}</h1><p style="max-width:680px;font-size:18px;line-height:1.7">${esc(T[pg] || 'Page not found.')}</p>`;
      if (pg === 'contact') form('iqf', inp('name', 'Name', 'text', user ? user.name : '', 'required') + inp('email', 'Email', 'email', user ? user.email : '', 'required') + inp('message', 'Message', 'text', '', 'required'), 'Send message', async d => { await api('/inquiries', 'POST', d); document.getElementById('err').textContent = 'Message sent! We will get back to you soon.'; });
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
        ctx.fillStyle = '#fff'; ctx.fillRect(0, 0, w, h);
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
      const renderer = new THREE.WebGLRenderer({ canvas: el, antialias: true, alpha: true, powerPreference: 'high-performance' });
      renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
      renderer.setClearColor(0x000000, 0);
      renderer.outputEncoding = THREE.sRGBEncoding;
      renderer.toneMapping = THREE.ACESFilmicToneMapping;
      renderer.toneMappingExposure = 0.95;
      const scene = new THREE.Scene(), camera = new THREE.PerspectiveCamera(38, 1, 0.1, 100);
      const envC = document.createElement('canvas'); envC.width = 512; envC.height = 256;
      const eg = envC.getContext('2d');
      const egr = eg.createLinearGradient(0, 0, 0, 256);
      egr.addColorStop(0.0, '#101216'); egr.addColorStop(0.18, '#ffffff'); egr.addColorStop(0.28, '#262830');
      egr.addColorStop(0.46, '#d8dde6'); egr.addColorStop(0.50, '#09090b'); egr.addColorStop(1.0, '#050507');
      eg.fillStyle = egr; eg.fillRect(0, 0, 512, 256);
      eg.fillStyle = '#ffffff';
      eg.fillRect(40, 28, 140, 26); eg.fillRect(280, 20, 170, 32);
      eg.fillStyle = 'rgba(255,255,255,0.65)'; eg.fillRect(90, 96, 320, 14);
      const envTex = new THREE.CanvasTexture(envC);
      envTex.mapping = THREE.EquirectangularReflectionMapping;
      envTex.encoding = THREE.sRGBEncoding;
      const pmrem = new THREE.PMREMGenerator(renderer);
      const envRT = pmrem.fromEquirectangular(envTex);
      scene.environment = envRT.texture;
      envTex.dispose(); pmrem.dispose();
      camera.position.set(-0.25, 0.55, 3.6);
      camera.lookAt(0, -0.1, 0);
      scene.add(new THREE.HemisphereLight(0xffffff, 0x08080a, 0.22));
      const k1 = new THREE.DirectionalLight(0xffffff, 0.65); k1.position.set(5, 8, 6); scene.add(k1);
      const k2 = new THREE.DirectionalLight(0xdde8ff, 0.35); k2.position.set(-6, 4, -5); scene.add(k2);
      const rim = new THREE.DirectionalLight(0xffffff, 0.4); rim.position.set(0, 3, -8); scene.add(rim);
      const fitCar = () => {
        const box = el.parentElement; if (!box) return;
        const w = box.clientWidth, h = box.clientHeight; if (!w || !h) return;
        const sw = sp.clientWidth;
        camera.fov = sw < 640 ? 48 : 38;
        renderer.setSize(w, h, false); camera.aspect = w / h; camera.updateProjectionMatrix();
        box.style.clipPath = 'none';
      };
      window.addEventListener('resize', fitCar); fitCar();
      let pivot = null;
      new THREE.GLTFLoader().load('/img/bmw_g82_m4_with_adro_kit_2022__www.vecarz.com/scene.gltf', gltf => {
        try {
          const m = gltf.scene;
          m.traverse(o => {
            if (o.isMesh && o.material) {
              o.material.envMap = scene.environment;
              o.material.envMapIntensity = 1.35;
              if (/PaintTNR/i.test(o.material.name || '')) {
                o.material.color.setHex(0xe0101c);
                o.material.metalness = 0.55;
                o.material.roughness = 0.2;
                if ('clearcoat' in o.material) { o.material.clearcoat = 1.0; o.material.clearcoatRoughness = 0.06; }
              }
              o.material.needsUpdate = true;
            }
          });
          const b = new THREE.Box3().setFromObject(m), sz = new THREE.Vector3(), ct = new THREE.Vector3();
          b.getSize(sz); b.getCenter(ct);
          const s = 2.0 / Math.max(sz.x, sz.y, sz.z || 1);
          m.scale.setScalar(s);
          m.position.set(-ct.x * s, -ct.y * s, -ct.z * s);
          pivot = new THREE.Group(); pivot.add(m);
          // 3D black horizontal surface directly beneath the car tyres, aligned with the car's angle
          const minY = (b.min.y - ct.y) * s, pw = sz.x * s * 1.48, pd = sz.z * s * 1.24;
          const plinth = new THREE.Mesh(
            new THREE.BoxGeometry(pw, 0.065, pd),
            new THREE.MeshPhysicalMaterial({ color: 0x060608, roughness: 0.08, metalness: 0.45, clearcoat: 1.0, clearcoatRoughness: 0.04, reflectivity: 1.0, envMap: scene.environment, envMapIntensity: 1.15 })
          );
          plinth.position.set(0, minY - 0.0325, 0);
          pivot.add(plinth);
          pivot.position.set(0, -0.14, 0.25);
          pivot.rotation.y = -0.85;
          scene.add(pivot);
          fitCar();
          renderer.render(scene, camera);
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
          (function loop() {
            if (sp && sp.style.display !== 'none' && !document.hidden && window.scrollY < sp.offsetHeight) {
              if (!reduce && pivot) {
                mx += (tx - mx) * 0.08; my += (ty - my) * 0.08;
                pivot.rotation.y = -0.85 + mx * 0.24;
                pivot.rotation.x = my * 0.09;
                camera.position.x = -0.25 + mx * 0.14;
                camera.position.y = 0.55 - my * 0.08;
                camera.lookAt(0, -0.1, 0);
              }
              renderer.render(scene, camera);
            }
            requestAnimationFrame(loop);
          })();
        } catch (err) { console.error('3D setup error:', err); clearTimeout(fb); ready(); }
      }, undefined, err => { console.error('3D load error:', err); clearTimeout(fb); ready(); });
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
  async function route() {
    const h = location.hash.slice(1) || '/', [path, qs] = h.split('?'), [, v = '', arg] = path.split('/'), q = new URLSearchParams(qs || '').get('q');
    const sp = document.getElementById('space');
    const showHero = v === '' || v === 'home';
    if (sp) { sp.style.display = showHero ? 'block' : 'none'; if (!showHero) sp.classList.remove('wait'); else { if (!heroInit) { heroInit = true; initHero(); } window.dispatchEvent(new Event('resize')); } }
    try { app.innerHTML = '<p class="muted">Loading…</p>'; const a = arg && decodeURIComponent(arg); if (v === 'shop') await views.shop(a, q); else if (v === 'rare') await views.shop('Limited Editions'); else if (v === 'info') await views.info(a); else await (views[v === '' ? 'home' : v] || views.home)(a); } catch (e) { app.innerHTML = '<h1>Oops</h1><p class="err">' + esc(e.message) + '</p>'; }
    window.scrollTo(0, 0);
  }
  async function boot() { if (localStorage.tok) try { user = await api('/me'); } catch { delete localStorage.tok; user = null; } document.getElementById('who').innerHTML = user ? (user.role === 'admin' ? '<a href="#/admin">Admin</a>' : '') + '<a href="#/account" class="nav-ico" aria-label="Account" title="Account"><img src="/img/icon-user.png" alt="Account"></a>' : '<a href="#/login" class="nav-ico" aria-label="Log in" title="Log in"><img src="/img/icon-user.png" alt="Log in"></a>'; save(); route(); }
  window.onhashchange = route; boot();
}
app.get('/', (q, s) => s.type('html').send(PAGE.replace('__G_CID__', JSON.stringify(E.GOOGLE_CLIENT_ID || ''))));
app.use((e, q, s, n) => { if (!e.status) console.error(e); s.status(e.status || 500).json({ error: e.status ? e.message : 'Server error' }); });
module.exports = app;
if (require.main === module) {
  connectDb().then(() => app.listen(E.PORT || 3000, () => console.log('Pit Stop on http://localhost:' + (E.PORT || 3000))));
}

