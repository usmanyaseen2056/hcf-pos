-- Home Comfort POS: the database account the app uses (run once by install.ps1, as the PostgreSQL
-- superuser, with psql -v app_role=... -v app_db=... -v app_password=...).
--
-- The account is NOT a superuser: it cannot create roles or databases, and it can only open its own
-- database, which it owns (so migrations, pg_dump backups and pg-boss work). The superuser password
-- is typed by the person installing and is never stored.
CREATE ROLE :"app_role" LOGIN PASSWORD :'app_password'
  NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION NOBYPASSRLS NOINHERIT;
CREATE DATABASE :"app_db" OWNER :"app_role" ENCODING 'UTF8' TEMPLATE template0;
-- Nobody else may open the shop database …
REVOKE ALL ON DATABASE :"app_db" FROM PUBLIC;
-- … and the app account may not open the others.
REVOKE CONNECT ON DATABASE postgres FROM PUBLIC;
REVOKE CONNECT ON DATABASE template1 FROM PUBLIC;
