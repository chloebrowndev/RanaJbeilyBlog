const express = require('express');
const session = require('express-session');
const DB = require('better-sqlite3');
const bcrypt = require('bcryptjs');
const multer = require('multer');
const helmet = require('helmet');
const path = require('path');
const fs = require('fs');

const app = express();
const db = new DB('blog.sqlite');
const dir = path.join(__dirname, 'public', 'uploads');

fs.mkdirSync(dir, { recursive: true });
db.pragma('journal_mode=WAL');
db.pragma('foreign_keys=ON');

db.exec(`
  CREATE TABLE IF NOT EXISTS admins(
    id INTEGER PRIMARY KEY,
    username TEXT UNIQUE,
    password_hash TEXT
  );
  CREATE TABLE IF NOT EXISTS articles(
    id INTEGER PRIMARY KEY,
    title TEXT,
    excerpt TEXT,
    body TEXT,
    category TEXT,
    image TEXT,
    published_at TEXT
  );
  CREATE TABLE IF NOT EXISTS likes(
    id INTEGER PRIMARY KEY,
    article_id INTEGER REFERENCES articles(id) ON DELETE CASCADE,
    full_name TEXT,
    UNIQUE(article_id, full_name)
  );
  CREATE TABLE IF NOT EXISTS comments(
    id INTEGER PRIMARY KEY,
    article_id INTEGER REFERENCES articles(id) ON DELETE CASCADE,
    full_name TEXT,
    comment TEXT,
    created_at TEXT DEFAULT CURRENT_TIMESTAMP
  );
`);

// Replace these two text values with your actual admin username and password
const ADMIN_USER = 'rana';
const ADMIN_PASS = 'Ashlandhigh0';

if (
  ADMIN_USER &&
  ADMIN_PASS &&
  !db.prepare('SELECT id FROM admins WHERE username=?').get(ADMIN_USER)
) {
  db.prepare('INSERT INTO admins(username,password_hash) VALUES(?,?)').run(
    ADMIN_USER,
    bcrypt.hashSync(ADMIN_PASS, 12)
  );
}

app.use(helmet({ contentSecurityPolicy: false }));
app.use(express.json());
app.use(express.urlencoded({ extended: true }));
app.use(
  session({
    secret: process.env.SESSION_SECRET || 'change-this-secret',
    resave: false,
    saveUninitialized: false,
    cookie: {
      httpOnly: true,
      sameSite: 'lax',
      secure: process.env.NODE_ENV === 'production',
    },
  })
);
app.use(express.static('public'));

const store = multer.diskStorage({
  destination: dir,
  filename: (r, f, cb) =>
    cb(
      null,
      Date.now() + '-' + Math.random().toString(36).slice(2) + path.extname(f.originalname).toLowerCase()
    ),
});

const image = multer({
  storage: store,
  limits: { fileSize: 5 * 1024 * 1024 },
  fileFilter: (r, f, cb) => cb(null, /^image\/(jpeg|png|webp|gif)$/.test(f.mimetype)),
});

const clean = (v, n) => String(v || '').trim().slice(0, n);
const auth = (q, s, n) => (q.session.admin ? n() : s.status(401).json({ error: 'Please sign in again.' }));
const fields = (q) => [
  clean(q.body.title, 180),
  clean(q.body.excerpt, 350),
  clean(q.body.body, 50000),
  clean(q.body.category, 60) || 'Personal',
  clean(q.body.published_at, 20) || new Date().toISOString().slice(0, 10),
];

app.get('/', (q, s) => {
  const indexPath = path.join(__dirname, 'public', 'index.html');
  if (fs.existsSync(indexPath)) {
    return s.sendFile(indexPath);
  }
  s.send('Blog server is running. Add public/index.html to display your homepage.');
});

app.get('/api/articles', (q, s) => {
  const limit = Math.min(+q.query.limit || 6, 30);
  const offset = Math.max(+q.query.offset || 0, 0);
  const articles = db
    .prepare(
      `SELECT a.*,
        (SELECT count(*) FROM likes WHERE article_id=a.id) likes,
        (SELECT count(*) FROM comments WHERE article_id=a.id) comments
       FROM articles a
       ORDER BY published_at DESC, id DESC
       LIMIT ? OFFSET ?`
    )
    .all(limit, offset);
  const total = db.prepare('SELECT count(*) n FROM articles').get().n;
  s.json({ articles, total, hasMore: offset + articles.length < total });
});

app.get('/api/articles/:id', (q, s) => {
  const a = db
    .prepare(
      `SELECT a.*,
        (SELECT count(*) FROM likes WHERE article_id=a.id) likes,
        (SELECT count(*) FROM comments WHERE article_id=a.id) comments
       FROM articles a
       WHERE id=?`
    )
    .get(+q.params.id);
  if (!a) return s.status(404).json({ error: 'Article not found' });
  s.json({
    article: a,
    comments: db.prepare('SELECT * FROM comments WHERE article_id=? ORDER BY id DESC').all(a.id),
  });
});

app.post('/api/articles/:id/like', (q, s) => {
  const n = clean(q.body.fullName, 100);
  if (n.length < 2) return s.status(400).json({ error: 'Enter your full name' });
  try {
    db.prepare('INSERT INTO likes(article_id,full_name) VALUES(?,?)').run(+q.params.id, n);
    s.json({ likes: db.prepare('SELECT count(*) n FROM likes WHERE article_id=?').get(+q.params.id).n });
  } catch (e) {
    s.status(409).json({ error: 'This name has already liked this article, or the article does not exist.' });
  }
});

app.post('/api/articles/:id/comments', (q, s) => {
  const n = clean(q.body.fullName, 100);
  const c = clean(q.body.comment, 2000);
  if (n.length < 2 || c.length < 2) return s.status(400).json({ error: 'Enter your full name and comment' });
  if (!db.prepare('SELECT id FROM articles WHERE id=?').get(+q.params.id)) {
    return s.status(404).json({ error: 'Article not found' });
  }
  db.prepare('INSERT INTO comments(article_id,full_name,comment) VALUES(?,?,?)').run(+q.params.id, n, c);
  s.json({ fullName: n, comment: c });
});

app.post('/api/admin/login', (q, s) => {
  const a = db.prepare('SELECT * FROM admins WHERE username=?').get(clean(q.body.username, 80));
  if (!a || !bcrypt.compareSync(String(q.body.password || ''), a.password_hash)) {
    return s.status(401).json({ error: 'Incorrect username or password' });
  }
  q.session.admin = a.id;
  s.json({ ok: true });
});

app.get('/api/admin/me', (q, s) => auth(q, s, () => s.json({ ok: true })));
app.post('/api/admin/logout', (q, s) => {
  q.session.destroy(() => s.json({ ok: true }));
});

app.get('/api/admin/dashboard', (q, s) =>
  auth(q, s, () =>
    s.json({
      articles: db
        .prepare(
          `SELECT a.*,
            (SELECT count(*) FROM likes WHERE article_id=a.id) likes,
            (SELECT count(*) FROM comments WHERE article_id=a.id) comments
           FROM articles a
           ORDER BY published_at DESC, id DESC`
        )
        .all(),
      likes: db
        .prepare('SELECT l.*, a.title FROM likes l JOIN articles a ON a.id=l.article_id ORDER BY l.id DESC')
        .all(),
      comments: db
        .prepare('SELECT c.*, a.title FROM comments c JOIN articles a ON a.id=c.article_id ORDER BY c.id DESC')
        .all(),
    })
  )
);

app.post('/api/admin/articles', auth, image.single('image'), (q, s) => {
  const a = fields(q);
  if (!a[0] || !a[2]) return s.status(400).json({ error: 'Title and article text are required' });
  const r = db
    .prepare('INSERT INTO articles(title,excerpt,body,category,image,published_at) VALUES(?,?,?,?,?,?)')
    .run(...a, q.file ? '/uploads/' + q.file.filename : '');
  s.json({ id: r.lastInsertRowid });
});

app.put('/api/admin/articles/:id', auth, image.single('image'), (q, s) => {
  const old = db.prepare('SELECT * FROM articles WHERE id=?').get(+q.params.id);
  const a = fields(q);
  if (!old) return s.status(404).json({ error: 'Article not found' });
  if (!a[0] || !a[2]) return s.status(400).json({ error: 'Title and article text are required' });
  db.prepare(
    'UPDATE articles SET title=?, excerpt=?, body=?, category=?, image=?, published_at=? WHERE id=?'
  ).run(...a, q.file ? '/uploads/' + q.file.filename : old.image, old.id);
  s.json({ ok: true });
});

app.delete('/api/admin/articles/:id', auth, (q, s) => {
  db.prepare('DELETE FROM articles WHERE id=?').run(+q.params.id);
  s.json({ ok: true });
});

app.delete('/api/admin/comments/:id', auth, (q, s) => {
  db.prepare('DELETE FROM comments WHERE id=?').run(+q.params.id);
  s.json({ ok: true });
});

app.use((e, q, s, n) => s.status(400).json({ error: e.message || 'Request failed' }));

const port = process.env.PORT || 3000;
app.listen(port, () => console.log('Blog running on port ' + port));