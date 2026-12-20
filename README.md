# Asset QR – multi-company asset register with QR labels (PWA)

One website serves many companies. Each company has its own users, assets, logo, and colour.

| Who | What they can do |
|---|---|
| **Platform owner** (you) | Create companies, set their logo, colour and tag prefix, create each company's first admin, turn a company on or off, and open any company. |
| **Company admin** | Add users, choose each user's access (Admin / Editor / Viewer / Custom), reset passwords, turn users off, and edit the company name, logo and colour. |
| **Company users** | Work with assets according to their permissions: view, add, edit, delete, print labels, import/export. |
| **Anyone who scans** | Sees the asset and owner details on the scan page. No login is needed. |

**Sign-in:** choose the company, then type the username and password. Platform owners choose "Platform owner" and use their email.
New users and users whose password was reset must choose their own password at their next sign-in.
Each company has its own login link (`index.html?c=company-code`) that selects the company automatically.

## Try it (demo mode)
While `config.js` has no Firebase key, the app runs in **demo mode** with sample companies, and the data stays in that browser.
Demo logins are shown on the sign-in screen.

## Go live (about 20 minutes)

### 1. Firebase project
1. https://console.firebase.google.com → **Add project** (for example `asset-qr`).
2. **Build → Firestore Database → Create database** → Production mode → pick a location.
3. **Build → Authentication → Get started → Email/Password → Enable.**

### 2. Security rules
**Firestore → Rules**: paste all of `firestore.rules` → **Publish**.
The rules keep every company's data separate. A user can only reach their own company, and only with the permissions their admin gave them.

### 3. Make yourself the platform owner
1. **Authentication → Users → Add user** → your email and a strong password.
2. Copy your **User UID**.
3. **Firestore → Start collection** → ID `superadmins` → document ID = **your UID** → field `name` = `Hassan` → Save.

### 4. Connect and publish
1. **Project settings ⚙️ → Your apps → Web `</>`** → register → copy the `firebaseConfig` values into `config.js`.
2. Deploy to Netlify: **Add new site → Deploy manually** → drag this folder in.
3. Put your Netlify address in `publicUrl` in `config.js`, then drag the folder in again.
4. **Firebase → Authentication → Settings → Authorized domains** → add the Netlify domain.

### 5. Add companies
Sign in as **Platform owner** → **＋ Add company** → enter the name, code, colour, logo, and the first admin's username and temporary password.
The app then shows the login details, ready to copy or send on WhatsApp.

> Set `publicUrl` before printing real labels. Every QR code contains that address.

## How users and passwords work
- Usernames only need to be unique inside a company, so two companies can both have `admin`.
- Behind the scenes, each username gets a hidden sign-in email (`username.company.xxxx@users.assetqr.app`). Nobody needs to know it.
- **Reset password:** the admin types a new temporary password. Because Firebase's free plan can't change another person's password, the app creates a fresh sign-in for the same username and retires the old one. The user keeps the same name, permissions and username.
- **Turning a user off** blocks them immediately. Turning a **company** off blocks all of its users and its scan pages.

## Database layout (Firestore)
```
superadmins/{uid}              platform owners (console only)
companies/{code}               name, logo, color, tagPrefix, active
companies/{code}/assets/{id}   the assets
members/{uid}                  cid, username, displayName, perms{...}, role, active, mustChangePassword
logins/{code__username}        username → hidden sign-in email
```

## Printing labels and Excel import
These work as before. In the print dialog, choose **A4**, **100% / Actual size**, and **no headers or footers**. For Excel import, save the file as **CSV UTF-8**.

## Privacy note
The scan page shows the owner's name, phone and email to anyone holding the sticker.
