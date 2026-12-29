-- Hand-written down migration for 0011_staff_identity. Drops the staff
-- tables. The pfp_staff role stays (roles are cluster-level and never
-- dropped by a down migration). Revert the code commit too: the
-- definition files name these tables.
drop table if exists "staff_roles";
drop table if exists "staff";
