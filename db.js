// Data layer for the multi-company Asset QR platform.
// Two backends with the same API: Firebase (live) and a local demo store.
import { CONFIG } from './config.js';

const FB_VER = '10.12.2';
export const demoMode = !CONFIG.firebase || !CONFIG.firebase.apiKey;
export const SUPER = '__super__';

export const PERMS = [
  ['view', 'View assets'],
  ['add', 'Add assets'],
  ['edit', 'Edit assets & owners'],
  ['delete', 'Delete assets'],
  ['labels', 'Print QR labels'],
  ['export', 'Import / export Excel'],
  ['users', 'Manage users & company settings']
];
const ALL = Object.fromEntries(PERMS.map(([k]) => [k, true]));
const NONE = Object.fromEntries(PERMS.map(([k]) => [k, false]));
export const ROLES = {
  admin: { label: 'Admin', perms: { ...ALL } },
  editor: { label: 'Editor', perms: { ...NONE, view: true, add: true, edit: true, labels: true, export: true } },
  viewer: { label: 'Viewer', perms: { ...NONE, view: true } },
  custom: { label: 'Custom', perms: null }
};
export function roleFromPerms(p) {
  for (const [k, r] of Object.entries(ROLES)) if (r.perms && PERMS.every(([x]) => !!p[x] === !!r.perms[x])) return k;
  return 'custom';
}
export const normUser = (u) => String(u || '').trim().toLowerCase();
export const validUser = (u) => /^[a-z0-9][a-z0-9._-]{2,29}$/.test(u);
export const slug = (s) => String(s || '').toLowerCase().normalize('NFKD').replace(/[^\w\s-]/g, '').trim().replace(/[\s_]+/g, '-').replace(/-+/g, '-').slice(0, 30);
export const validCid = (c) => /^[a-z0-9][a-z0-9-]{1,29}$/.test(c);
const loginKey = (cid, u) => `${cid}__${normUser(u)}`;
function rand(n) {
  const c = 'abcdefghijkmnpqrstuvwxyz23456789ABCDEFGHJKLMNPQRSTUVWXYZ';
  const a = new Uint8Array(n); crypto.getRandomValues(a);
  return [...a].map((b) => c[b % c.length]).join('');
}
const authEmail = (cid, u) => `${normUser(u)}.${cid}.${rand(6).toLowerCase()}@users.assetqr.app`;
const nowIso = () => new Date().toISOString();
const err = (msg) => Object.assign(new Error(msg), { friendly: true });

// =====================================================================
//  FIREBASE BACKEND
// =====================================================================
let fb = null;
async function loadFb() {
  if (fb) return fb;
  const base = `https://www.gstatic.com/firebasejs/${FB_VER}`;
  const [appMod, A, F] = await Promise.all([
    import(`${base}/firebase-app.js`), import(`${base}/firebase-auth.js`), import(`${base}/firebase-firestore.js`)
  ]);
  const app = appMod.initializeApp(CONFIG.firebase);
  fb = { appMod, A, F, auth: A.getAuth(app), db: F.getFirestore(app) };
  return fb;
}

const FB = {
  async listCompanies() {
    const { db, F } = await loadFb();
    const s = await F.getDocs(F.collection(db, 'companies'));
    return s.docs.map((d) => ({ id: d.id, ...d.data() }));
  },
  async getCompany(cid) {
    const { db, F } = await loadFb();
    const s = await F.getDoc(F.doc(db, 'companies', cid));
    return s.exists() ? { id: s.id, ...s.data() } : null;
  },
  async buildSession(user) {
    const { db, F } = await loadFb();
    let sup = null;
    try { sup = await F.getDoc(F.doc(db, 'superadmins', user.uid)); } catch (e) {}
    if (sup && sup.exists()) {
      return { uid: user.uid, isSuper: true, username: user.email, displayName: sup.data().name || 'Platform owner', perms: { ...ALL }, cid: null, role: 'owner' };
    }
    const m = await F.getDoc(F.doc(db, 'members', user.uid));
    if (!m.exists()) return null;
    const md = m.data();
    const company = await FB.getCompany(md.cid);
    return { uid: user.uid, isSuper: false, ...md, company };
  },
  currentSession() {
    return loadFb().then(({ auth, A }) => new Promise((resolve) => {
      const un = A.onAuthStateChanged(auth, async (u) => {
        un();
        if (!u) return resolve(null);
        try { resolve(await FB.buildSession(u)); } catch (e) { resolve(null); }
      });
    }));
  },
  async signIn(cid, username, password) {
    const { db, F, A, auth } = await loadFb();
    let email;
    if (cid === SUPER) email = username.trim();
    else {
      const l = await F.getDoc(F.doc(db, 'logins', loginKey(cid, username)));
      if (!l.exists()) throw err('Wrong username or password.');
      email = l.data().email;
    }
    try { await A.signInWithEmailAndPassword(auth, email, password); }
    catch (e) { throw err(e.code === 'auth/too-many-requests' ? 'Too many tries. Wait a few minutes and try again.' : 'Wrong username or password.'); }
    return auth.currentUser;
  },
  async signOut() { const { auth, A } = await loadFb(); await A.signOut(auth); },
  async changePassword(current, next) {
    const { auth, A, db, F } = await loadFb();
    const u = auth.currentUser;
    try { await A.reauthenticateWithCredential(u, A.EmailAuthProvider.credential(u.email, current)); }
    catch (e) { throw err('Current password is wrong.'); }
    await A.updatePassword(u, next);
    try { await F.updateDoc(F.doc(db, 'members', u.uid), { mustChangePassword: false, passwordChangedAt: nowIso() }); } catch (e) {}
  },
  async touchLogin(uid) {
    const { db, F } = await loadFb();
    try { await F.updateDoc(F.doc(db, 'members', uid), { lastLogin: nowIso() }); } catch (e) {}
  },
  // ---- assets ----
  async listAssets(cid) {
    const { db, F } = await loadFb();
    const s = await F.getDocs(F.collection(db, 'companies', cid, 'assets'));
    return s.docs.map((d) => ({ id: d.id, ...d.data() }));
  },
  async getAsset(cid, id) {
    const { db, F } = await loadFb();
    const s = await F.getDoc(F.doc(db, 'companies', cid, 'assets', id));
    return s.exists() ? { id: s.id, ...s.data() } : null;
  },
  async saveAsset(cid, id, data) {
    const { db, F } = await loadFb();
    if (id) { await F.setDoc(F.doc(db, 'companies', cid, 'assets', id), data, { merge: true }); return id; }
    const r = await F.addDoc(F.collection(db, 'companies', cid, 'assets'), data);
    return r.id;
  },
  async deleteAsset(cid, id) { const { db, F } = await loadFb(); await F.deleteDoc(F.doc(db, 'companies', cid, 'assets', id)); },
  // ---- members ----
  async listMembers(cid) {
    const { db, F } = await loadFb();
    const s = await F.getDocs(F.query(F.collection(db, 'members'), F.where('cid', '==', cid)));
    return s.docs.map((d) => ({ id: d.id, ...d.data() }));
  },
  async newAuthUser(email, password) {
    // Uses a second Firebase app so the admin stays signed in.
    const { appMod, A } = await loadFb();
    const sec = appMod.initializeApp(CONFIG.firebase, 'creator-' + rand(6));
    try {
      const secAuth = A.getAuth(sec);
      const cred = await A.createUserWithEmailAndPassword(secAuth, email, password);
      await A.signOut(secAuth);
      return cred.user.uid;
    } finally { try { await appMod.deleteApp(sec); } catch (e) {} }
  },
  async createMember(cid, { username, displayName, password, perms, active = true }, by) {
    const { db, F } = await loadFb();
    const u = normUser(username);
    const exists = await F.getDoc(F.doc(db, 'logins', loginKey(cid, u)));
    if (exists.exists()) throw err(`Username "${u}" is already used in this company.`);
    const email = authEmail(cid, u);
    const uid = await FB.newAuthUser(email, password);
    const doc = { cid, username: u, displayName, perms, role: roleFromPerms(perms), active, mustChangePassword: true, authEmail: email, createdAt: nowIso(), createdBy: by || '' };
    await F.setDoc(F.doc(db, 'members', uid), doc);
    await F.setDoc(F.doc(db, 'logins', loginKey(cid, u)), { cid, username: u, email });
    return uid;
  },
  async updateMember(uid, patch) {
    const { db, F } = await loadFb();
    if (patch.perms) patch.role = roleFromPerms(patch.perms);
    await F.updateDoc(F.doc(db, 'members', uid), patch);
  },
  async resetMemberPassword(m, password) {
    // A password can't be changed for another user without a server,
    // so we create a fresh sign-in for the same username and retire the old one.
    const { db, F } = await loadFb();
    const email = authEmail(m.cid, m.username);
    const uid = await FB.newAuthUser(email, password);
    const { id, ...rest } = m;
    await F.setDoc(F.doc(db, 'members', uid), { ...rest, authEmail: email, mustChangePassword: true, passwordResetAt: nowIso() });
    await F.setDoc(F.doc(db, 'logins', loginKey(m.cid, m.username)), { cid: m.cid, username: m.username, email });
    await F.deleteDoc(F.doc(db, 'members', m.id));
    return uid;
  },
  async deleteMember(m) {
    const { db, F } = await loadFb();
    await F.deleteDoc(F.doc(db, 'logins', loginKey(m.cid, m.username)));
    await F.deleteDoc(F.doc(db, 'members', m.id));
  },
  // ---- companies ----
  async createCompany(cid, data, firstAdmin, by) {
    const { db, F } = await loadFb();
    const ex = await F.getDoc(F.doc(db, 'companies', cid));
    if (ex.exists()) throw err(`Company code "${cid}" is already used.`);
    await F.setDoc(F.doc(db, 'companies', cid), { ...data, active: true, createdAt: nowIso() });
    await FB.createMember(cid, { ...firstAdmin, perms: { ...ALL } }, by);
  },
  async updateCompany(cid, patch) {
    const { db, F } = await loadFb();
    await F.updateDoc(F.doc(db, 'companies', cid), { ...patch, updatedAt: nowIso() });
  }
};

// =====================================================================
//  DEMO BACKEND (localStorage)
// =====================================================================
const DKEY = 'assetqr_mc_demo_v1', SKEY = 'assetqr_mc_demo_session';
function dLoad() {
  let s = null;
  try { s = JSON.parse(localStorage.getItem(DKEY)); } catch (e) {}
  if (!s) { s = demoSeed(); dSave(s); }
  return s;
}
function dSave(s) { localStorage.setItem(DKEY, JSON.stringify(s)); }
function demoSeed() {
  const t = nowIso();
  const s = { companies: {}, assets: {}, members: {}, logins: {}, auth: {}, supers: {} };
  const addAuth = (email, pw) => { const uid = rand(20); s.auth[email] = { uid, password: pw }; return uid; };
  const sup = addAuth('owner@demo.com', 'owner123'); s.supers[sup] = { name: 'Platform owner' };
  const addMember = (cid, username, displayName, pw, perms, mustChange = false) => {
    const email = authEmail(cid, username); const uid = addAuth(email, pw);
    s.members[uid] = { cid, username, displayName, perms, role: roleFromPerms(perms), active: true, mustChangePassword: mustChange, authEmail: email, createdAt: t };
    s.logins[loginKey(cid, username)] = { cid, username, email };
  };
  s.companies['alpha-arcades'] = { name: 'Alpha Arcades', color: '#0f4c81', tagPrefix: 'ALP-', logo: '', active: true, createdAt: t };
  s.companies['beta-vending'] = { name: 'Beta Vending Co.', color: '#7b2d8b', tagPrefix: 'BV-', logo: '', active: true, createdAt: t };
  addMember('alpha-arcades', 'admin', 'Alpha Admin', 'admin123', { ...ALL });
  addMember('alpha-arcades', 'sara', 'Sara Mohammed', 'sara123', { ...ROLES.viewer.perms });
  addMember('alpha-arcades', 'omar', 'Omar Khalid', 'omar123', { ...ROLES.editor.perms }, true);
  addMember('beta-vending', 'admin', 'Beta Admin', 'admin123', { ...ALL });
  const A = (o) => ({ createdAt: t, updatedAt: t, history: [], notes: '', ...o });
  s.assets['alpha-arcades'] = {
    [rand(20)]: A({ tag: 'ALP-0001', name: 'Dell Latitude 5440', type: 'Laptop', serial: 'DL5440-88231', brand: 'Dell', model: 'Latitude 5440', status: 'In use',
      owner: { name: 'Ahmed Ali', empId: '10234', dept: 'Finance', phone: '+966500000001', email: 'ahmed@example.com' }, location: 'Riyadh HQ – 2nd floor',
      purchaseDate: '2025-03-10', assignedDate: '2025-04-01', warrantyEnd: '2028-03-10',
      history: [{ name: 'Sara Mohammed', empId: '10111', dept: 'HR', from: '2025-03-12', to: '2025-04-01', note: '' }] }),
    [rand(20)]: A({ tag: 'ALP-0002', name: 'POS terminal A920', type: 'POS terminal', serial: 'PAX-A920-5521', brand: 'PAX', model: 'A920', status: 'In use',
      owner: { name: 'Omar Khalid', empId: '10587', dept: 'Operations', phone: '+966500000002', email: 'omar@example.com' }, location: 'Riyadh Park branch',
      purchaseDate: '2025-09-20', assignedDate: '2025-09-22', warrantyEnd: '2026-09-20' }),
    [rand(20)]: A({ tag: 'ALP-0003', name: 'HP LaserJet Pro', type: 'Printer', serial: 'VNB3K21456', brand: 'HP', model: 'M404dn', status: 'In repair',
      owner: { name: '', empId: '', dept: 'IT', phone: '', email: '' }, location: 'Jeddah branch', purchaseDate: '2023-06-01', warrantyEnd: '2025-06-01', notes: 'Paper jam sensor fault' })
  };
  s.assets['beta-vending'] = {
    [rand(20)]: A({ tag: 'BV-0001', name: 'Snack vending machine', type: 'Vending machine', serial: 'VM-77120', brand: 'Necta', model: 'Snakky', status: 'In use',
      owner: { name: 'Faisal Saad', empId: '501', dept: 'Field team', phone: '+966511111111', email: '' }, location: 'King Fahd Road site', purchaseDate: '2024-02-01', assignedDate: '2024-02-05' })
  };
  return s;
}
const D = {
  async listCompanies() { const s = dLoad(); return Object.entries(s.companies).map(([id, v]) => ({ id, ...v })); },
  async getCompany(cid) { const s = dLoad(); return s.companies[cid] ? { id: cid, ...s.companies[cid] } : null; },
  sessionFor(uid) {
    const s = dLoad();
    if (s.supers[uid]) { const email = Object.keys(s.auth).find((e) => s.auth[e].uid === uid); return { uid, isSuper: true, username: email, displayName: s.supers[uid].name, perms: { ...ALL }, cid: null, role: 'owner' }; }
    const m = s.members[uid]; if (!m) return null;
    return { uid, isSuper: false, ...m, company: s.companies[m.cid] ? { id: m.cid, ...s.companies[m.cid] } : null };
  },
  async currentSession() { const uid = localStorage.getItem(SKEY); return uid ? D.sessionFor(uid) : null; },
  async buildSession(u) { return D.sessionFor(u.uid); },
  async signIn(cid, username, password) {
    const s = dLoad();
    let email = cid === SUPER ? username.trim().toLowerCase() : (s.logins[loginKey(cid, username)] || {}).email;
    const a = email && s.auth[email];
    if (!a || a.password !== password) throw err('Wrong username or password.');
    localStorage.setItem(SKEY, a.uid);
    return { uid: a.uid, email };
  },
  async signOut() { localStorage.removeItem(SKEY); },
  async changePassword(current, next) {
    const s = dLoad(); const uid = localStorage.getItem(SKEY);
    const email = Object.keys(s.auth).find((e) => s.auth[e].uid === uid);
    if (!email || s.auth[email].password !== current) throw err('Current password is wrong.');
    s.auth[email].password = next;
    if (s.members[uid]) { s.members[uid].mustChangePassword = false; s.members[uid].passwordChangedAt = nowIso(); }
    dSave(s);
  },
  async touchLogin(uid) { const s = dLoad(); if (s.members[uid]) { s.members[uid].lastLogin = nowIso(); dSave(s); } },
  async listAssets(cid) { const s = dLoad(); return Object.entries(s.assets[cid] || {}).map(([id, v]) => ({ id, ...v })); },
  async getAsset(cid, id) { const s = dLoad(); const a = (s.assets[cid] || {})[id]; return a ? { id, ...a } : null; },
  async saveAsset(cid, id, data) {
    const s = dLoad(); s.assets[cid] = s.assets[cid] || {};
    const nid = id || rand(20); s.assets[cid][nid] = { ...(s.assets[cid][nid] || {}), ...data }; dSave(s); return nid;
  },
  async deleteAsset(cid, id) { const s = dLoad(); delete (s.assets[cid] || {})[id]; dSave(s); },
  async listMembers(cid) { const s = dLoad(); return Object.entries(s.members).filter(([, m]) => m.cid === cid).map(([id, m]) => ({ id, ...m })); },
  async createMember(cid, { username, displayName, password, perms, active = true }, by) {
    const s = dLoad(); const u = normUser(username);
    if (s.logins[loginKey(cid, u)]) throw err(`Username "${u}" is already used in this company.`);
    const email = authEmail(cid, u); const uid = rand(20);
    s.auth[email] = { uid, password };
    s.members[uid] = { cid, username: u, displayName, perms, role: roleFromPerms(perms), active, mustChangePassword: true, authEmail: email, createdAt: nowIso(), createdBy: by || '' };
    s.logins[loginKey(cid, u)] = { cid, username: u, email };
    dSave(s); return uid;
  },
  async updateMember(uid, patch) {
    const s = dLoad(); if (patch.perms) patch.role = roleFromPerms(patch.perms);
    s.members[uid] = { ...s.members[uid], ...patch }; dSave(s);
  },
  async resetMemberPassword(m, password) {
    const s = dLoad(); const email = authEmail(m.cid, m.username); const uid = rand(20);
    s.auth[email] = { uid, password };
    const { id, ...rest } = m;
    s.members[uid] = { ...rest, authEmail: email, mustChangePassword: true, passwordResetAt: nowIso() };
    s.logins[loginKey(m.cid, m.username)] = { cid: m.cid, username: m.username, email };
    delete s.members[m.id]; dSave(s); return uid;
  },
  async deleteMember(m) { const s = dLoad(); delete s.logins[loginKey(m.cid, m.username)]; delete s.members[m.id]; dSave(s); },
  async createCompany(cid, data, firstAdmin, by) {
    const s = dLoad(); if (s.companies[cid]) throw err(`Company code "${cid}" is already used.`);
    s.companies[cid] = { ...data, active: true, createdAt: nowIso() }; dSave(s);
    await D.createMember(cid, { ...firstAdmin, perms: { ...ALL } }, by);
  },
  async updateCompany(cid, patch) { const s = dLoad(); s.companies[cid] = { ...s.companies[cid], ...patch, updatedAt: nowIso() }; dSave(s); }
};

const B = demoMode ? D : FB;

// =====================================================================
//  PUBLIC API
// =====================================================================
export const listCompanies = () => B.listCompanies();
export const getCompany = (cid) => B.getCompany(cid);
export const currentSession = () => B.currentSession();
export const signOut = () => B.signOut();
export const changePassword = (c, n) => B.changePassword(c, n);

// Signs in and checks the account belongs to the chosen company and is active.
export async function signIn(cid, username, password) {
  const u = await B.signIn(cid, username, password);
  const sess = await B.buildSession(u);
  const fail = async (msg) => { await B.signOut(); throw err(msg); };
  if (!sess) return fail('This account has no access.');
  if (cid === SUPER) { if (!sess.isSuper) return fail('This account is not a platform owner.'); return sess; }
  if (sess.isSuper || sess.cid !== cid) return fail('Wrong username or password.');
  if (!sess.active) return fail('Your account is turned off. Contact your company admin.');
  if (!sess.company || sess.company.active === false) return fail('This company account is not active. Contact the platform owner.');
  B.touchLogin(sess.uid);
  return sess;
}

export const listAssets = (cid) => B.listAssets(cid);
export const getAsset = (cid, id) => (cid && id ? B.getAsset(cid, id) : Promise.resolve(null));
export function saveAsset(cid, id, data) {
  const clean = JSON.parse(JSON.stringify(data)); delete clean.id;
  clean.updatedAt = nowIso(); if (!id) clean.createdAt = nowIso();
  return B.saveAsset(cid, id, clean);
}
export const deleteAsset = (cid, id) => B.deleteAsset(cid, id);

export const listMembers = (cid) => B.listMembers(cid);
export const createMember = (cid, data, by) => B.createMember(cid, data, by);
export const updateMember = (uid, patch) => B.updateMember(uid, patch);
export const resetMemberPassword = (m, pw) => B.resetMemberPassword(m, pw);
export const deleteMember = (m) => B.deleteMember(m);

export const createCompany = (cid, data, admin, by) => B.createCompany(cid, data, admin, by);
export const updateCompany = (cid, patch) => B.updateCompany(cid, patch);

export function resetDemo() { localStorage.removeItem(DKEY); localStorage.removeItem(SKEY); }
