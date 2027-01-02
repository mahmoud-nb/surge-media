---
question: "Which databases are supported?"
order: 3
status: available
keywords: ["database","sqlite","postgresql","postgres","mysql","mariadb","migrations","tls","ssl","encryption"]
---
SQLite, PostgreSQL and MySQL / MariaDB, with the same image. Migrations are applied automatically at startup.

SQLite is enough for a single server and moderate traffic. Move to PostgreSQL or MySQL as soon as you need several instances or sustained writes: the dashboard warns you when SQLite becomes a bottleneck.

The connection to PostgreSQL, MySQL or MariaDB can be encrypted (TLS), with a check of the certificate of the database: end `DATABASE_URL` with `?sslmode=verify-full` or `?ssl=true`.
