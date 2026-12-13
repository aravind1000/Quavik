-- Deliberate one-time sign-out at the Spring Boot 4 / Security 7 upgrade boundary.
-- Framework session attributes are implementation details; do not carry them across
-- a major upgrade. Accounts and every persisted learning aggregate remain intact.
delete from spring_session_attributes;
delete from spring_session;
