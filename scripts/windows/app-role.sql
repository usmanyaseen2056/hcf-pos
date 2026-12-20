-- Home Comfort POS: the database account the app uses (run by install.ps1, as the PostgreSQL
-- superuser, with psql -v app_role=... -v app_db=... -v app_password=...).
--
-- The account is NOT a superuser: it cannot create roles or databases, and it can only open its own
-- database, which it owns (so migrations, pg_dump backups and pg-boss work). The superuser password
-- is typed by the person installing and is never stored.
--
-- Safe to run again (a second install.ps1 run after a failed one): the account and the database are
-- made only when missing, and the account always gets the new password that install.ps1 wrote to .env.
SELECT format('CREATE ROLE %I', :'app_role')
  WHERE NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = :'app_role') \gexec
ALTER ROLE :"app_role" LOGIN PASSWORD :'app_password'
  NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION NOBYPASSRLS NOINHERIT;
SELECT format('CREATE DATABASE %I OWNER %I ENCODING %L TEMPLATE template0', :'app_db', :'app_role', 'UTF8')
  WHERE NOT EXISTS (SELECT 1 FROM pg_database WHERE datname = :'app_db') \gexec
ALTER DATABASE :"app_db" OWNER TO :"app_role";
-- Nobody else may open the shop database …
REVOKE ALL ON DATABASE :"app_db" FROM PUBLIC;
-- … and the app account may not open the others.
REVOKE CONNECT ON DATABASE postgres FROM PUBLIC;
REVOKE CONNECT ON DATABASE template1 FROM PUBLIC;
