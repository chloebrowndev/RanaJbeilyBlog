# Rana Jbeily Blog

## Run locally
1. Install Node.js 18+.
2. Extract the ZIP and open a terminal in this folder.
3. Run `npm install`.
4. Copy `.env.example` to `.env`; change the admin username, password and session secret.
5. Run `npm start`.
6. Visit http://localhost:3000 and http://localhost:3000/admin.html.

The SQLite database is created automatically. Keep `blog.sqlite` and `public/uploads/` on persistent storage when deploying. Use HTTPS, a strong session secret, backups, rate limiting and spam moderation for a public production site.

Admin can create, edit and delete articles, upload images, set article category and publication date, review likes/comments and delete comments. Publication dates are stored but not displayed on the homepage cards. Visitors enter their full name to like/comment; a name can like an article once, but this is not identity verification.

Contact details are public as requested. Check that you want the email and phone number displayed publicly before launch.
