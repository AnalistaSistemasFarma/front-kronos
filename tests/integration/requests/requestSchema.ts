/**
 * Minimal schema for the request routes in a temporary database. The request tables are created by hand
 * in the real databases (they are not Prisma models), so the test creates the columns the routes use.
 */
export const REQUEST_SCHEMA = `
CREATE TABLE [user] (id nvarchar(191) PRIMARY KEY, name nvarchar(255), email nvarchar(255), role nvarchar(50) NOT NULL DEFAULT 'user', isActive bit NOT NULL DEFAULT 1, id_user_sapsend int);
CREATE TABLE company (id_company int PRIMARY KEY, company nvarchar(255));
CREATE TABLE company_user (id_company_user int IDENTITY PRIMARY KEY, id_company int NOT NULL, id_user nvarchar(191) NOT NULL);
CREATE TABLE subprocess (id_subprocess int IDENTITY PRIMARY KEY, subprocess nvarchar(255), subprocess_url nvarchar(255));
CREATE TABLE subprocess_user_company (id_subprocess_user_company int IDENTITY PRIMARY KEY, id_subprocess int NOT NULL, id_company_user int NOT NULL);
CREATE TABLE department_user (id int IDENTITY PRIMARY KEY, id_user nvarchar(191), id_department int);
CREATE TABLE types_authorization (id int PRIMARY KEY, type_authorization nvarchar(255));
CREATE TABLE user_types_authorization (id int IDENTITY PRIMARY KEY, type_authorization int, id_user nvarchar(191));
CREATE TABLE status_case (id_status_case int PRIMARY KEY, status nvarchar(50));
CREATE TABLE category_request (id int PRIMARY KEY, category varchar(255), active tinyint, module_key nvarchar(50));
CREATE TABLE process_category (id int PRIMARY KEY, process varchar(255), id_category_request int, active tinyint);
CREATE TABLE requests_general (
  id int IDENTITY PRIMARY KEY, id_company int, id_requester nvarchar(1000), id_assigned nvarchar(1000), status_req int,
  subject_request varchar(255), resolution varchar(255), date_resolution datetime, id_executor_final nvarchar(1000),
  id_origin_task int, id_treasury_requests int, sapsend_auth_status nvarchar(20), sapsend_status_request nvarchar(60),
  sapsend_auth_error nvarchar(500), sapsend_auth_synced_at datetime);
CREATE TABLE process_category_request_general (id int IDENTITY PRIMARY KEY, id_request_general int, id_process_category int);
CREATE TABLE user_process_category_request_general (id int IDENTITY PRIMARY KEY, id_process_category int, id_user nvarchar(1000));
CREATE TABLE task_process_category (
  id int PRIMARY KEY, task nvarchar(1000), id_process_category int, active tinyint, is_sequential bit NOT NULL DEFAULT 0,
  display_order int, is_authorization bit DEFAULT 0, type_authorization int, closes_request bit NOT NULL DEFAULT 0,
  task_kind nvarchar(20) NOT NULL DEFAULT N'normal', start_delay_days int);
CREATE TABLE task_request_general (
  id int IDENTITY PRIMARY KEY, id_request_general int, id_task int, id_status int, id_assigned nvarchar(1000),
  id_executor_final nvarchar(1000), start_date datetime, end_date datetime, resolution nvarchar(1000), date_resolution datetime);
CREATE TABLE user_task_request_general (id int IDENTITY PRIMARY KEY, id_task int, id_user nvarchar(1000));
CREATE TABLE viewers_process_category (id int IDENTITY PRIMARY KEY, id_viewer nvarchar(1000), id_process_category int, scope_department bit NOT NULL DEFAULT 0);
CREATE TABLE preparers_process_category (id int IDENTITY PRIMARY KEY, id_preparer nvarchar(1000), id_process_category int);
CREATE TABLE validators_process_category (id int IDENTITY PRIMARY KEY, id_validator nvarchar(1000), id_process_category int, sequence_order int);
CREATE TABLE notes (id_note int IDENTITY PRIMARY KEY, note text, id_request int, id_process_category int, created_by nvarchar(1000), creation_date datetime DEFAULT GETDATE());
CREATE TABLE task_doc_template (id int IDENTITY PRIMARY KEY, id_task int, mode nvarchar(20));
CREATE TABLE task_sap_action (id int IDENTITY PRIMARY KEY, id_task int, active bit, trigger_event nvarchar(30));
CREATE TABLE task_condition_option (id int IDENTITY PRIMARY KEY, id_task int, id_option int);
CREATE TABLE request_form_value (id int IDENTITY PRIMARY KEY, id_request_general int, id_form_field int, id_option int, value_text nvarchar(max));
`;

/** One treasury flow with an authorization and the payment task, two companies and their people. */
export const REQUEST_SEED = `
INSERT INTO [user] (id, name, email, role, id_user_sapsend) VALUES
  ('u-board', 'Board', 'board@example.com', 'user', 1), ('u-other', 'Other', 'other@example.com', 'user', 2),
  ('u-owner', 'Owner', 'owner@example.com', 'user', 3), ('u-requester', 'Requester', 'requester@example.com', 'user', 4);
INSERT INTO company VALUES (1, 'One'), (2, 'Two');
INSERT INTO company_user (id_company, id_user) VALUES (1, 'u-board'), (2, 'u-other');
INSERT INTO subprocess (subprocess, subprocess_url) VALUES ('Payments', '/process/working-capital/payments-scheduling');
INSERT INTO subprocess_user_company (id_subprocess, id_company_user) VALUES (1, 1), (1, 2);
INSERT INTO status_case VALUES (1, 'Abierto'), (2, 'Resuelto'), (3, 'Cancelado'), (4, 'Sin Empezar'), (7, 'Devuelta');
INSERT INTO types_authorization VALUES (1, 'Area');
INSERT INTO category_request VALUES (1, 'Treasury', 1, NULL);
INSERT INTO process_category VALUES (1, 'Payment request', 1, 1);
INSERT INTO user_process_category_request_general (id_process_category, id_user) VALUES (1, 'u-owner');
INSERT INTO task_process_category (id, task, id_process_category, active, is_sequential, display_order, is_authorization, type_authorization) VALUES
  (10, N'Autorizar pago', 1, 1, 1, 1, 1, 1), (20, N'Programación de Pago', 1, 1, 1, 2, 0, NULL), (30, N'Archivar soporte', 1, 1, 0, 3, 0, NULL);
`;
