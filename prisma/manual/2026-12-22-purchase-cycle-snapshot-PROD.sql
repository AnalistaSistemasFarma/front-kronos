/*
  MANUAL STEP (PRODUCTION), database KRONOSDB. NOT EXECUTED: needs explicit authorization.
  Snapshot of the purchase cycle times, so a dashboard answers in seconds without reading SAP.
  Requested in SynerLink production conversation 1, messages 59835 and 59904 (2026-12-22).

  WHAT IT DOES (idempotent; it only creates what is missing; no existing table is altered):
    NEW  purchase_cycle_document  compact copy of the purchasing documents (dates, numbers, people,
                                  links). No amounts, no prices, no free notes. About 45 MB.
    NEW  purchase_cycle_chain     one row per chain request, order and invoice. About 35 MB.
    NEW  purchase_cycle_sync      state and last refresh of each company.
  Run BEFORE the code: the deploy checks that the tables exist (objetos-requeridos.json).
  SQL RULE 2026-11-25: one batch, XACT_ABORT, LOCK_TIMEOUT 5000, validation -> COMMIT or ROLLBACK + THROW.
  Rollback: 2026-12-22-purchase-cycle-snapshot-rollback.sql
*/
SET NOCOUNT ON; SET XACT_ABORT ON; SET LOCK_TIMEOUT 5000;
IF DB_NAME() NOT IN (N'KRONOSDB') THROW 53420, N'Unexpected database.', 1;

BEGIN TRANSACTION;

IF OBJECT_ID(N'dbo.purchase_cycle_document', N'U') IS NULL
  CREATE TABLE dbo.purchase_cycle_document (
    id_company   INT           NOT NULL,
    doc_kind     VARCHAR(20)   NOT NULL,
    doc_entry    INT           NOT NULL,
    doc_num      INT           NULL,
    payload      NVARCHAR(MAX) NOT NULL,
    updated_at   DATETIME2(0)  NOT NULL CONSTRAINT DF_purchase_cycle_document_updated DEFAULT SYSUTCDATETIME(),
    CONSTRAINT PK_purchase_cycle_document PRIMARY KEY CLUSTERED (id_company, doc_kind, doc_entry)
  );

IF OBJECT_ID(N'dbo.purchase_cycle_chain', N'U') IS NULL
BEGIN
  CREATE TABLE dbo.purchase_cycle_chain (
    id_company                 INT NOT NULL,
    row_hash                   CHAR(64) NOT NULL,
    chain_key                  VARCHAR(90) NOT NULL,
    chain_date                 DATE NOT NULL,
    chain_label                NVARCHAR(200) NOT NULL,
    current_step               NVARCHAR(40) NOT NULL,
    origin                     NVARCHAR(40) NOT NULL,
    requester                  NVARCHAR(120) NULL,
    buyer                      NVARCHAR(120) NULL,
    order_approver             NVARCHAR(120) NULL,
    invoice_approver           NVARCHAR(120) NULL,
    supplier                   NVARCHAR(200) NULL,
    request_label              NVARCHAR(150) NULL,
    order_label                NVARCHAR(150) NULL,
    receipt_label              NVARCHAR(150) NULL,
    invoice_label              NVARCHAR(150) NULL,
    credit_note_label          NVARCHAR(150) NULL,
    payment_label              NVARCHAR(150) NULL,
    request_created_at         VARCHAR(16) NULL,
    request_authorized_at      VARCHAR(16) NULL,
    order_created_at           VARCHAR(16) NULL,
    order_authorized_at        VARCHAR(16) NULL,
    received_at                VARCHAR(16) NULL,
    invoice_created_at         VARCHAR(16) NULL,
    invoice_authorized_at      VARCHAR(16) NULL,
    invoice_posted_at          VARCHAR(16) NULL,
    credit_note_at             VARCHAR(16) NULL,
    paid_at                    VARCHAR(16) NULL,
    request_key                VARCHAR(30) NULL,
    order_key                  VARCHAR(30) NULL,
    invoice_key                VARCHAR(30) NULL,
    received_order_key         VARCHAR(30) NULL,
    paid_invoice_key           VARCHAR(30) NULL,
    request_approval_hours     DECIMAL(10,2) NULL,
    request_approval_days      INT NULL,
    request_to_order_hours     DECIMAL(10,2) NULL,
    request_to_order_days      INT NULL,
    order_approval_hours       DECIMAL(10,2) NULL,
    order_approval_days        INT NULL,
    order_to_receipt_hours     DECIMAL(10,2) NULL,
    order_to_receipt_days      INT NULL,
    order_to_invoice_hours     DECIMAL(10,2) NULL,
    order_to_invoice_days      INT NULL,
    receipt_to_invoice_hours   DECIMAL(10,2) NULL,
    receipt_to_invoice_days    INT NULL,
    invoice_approval_hours     DECIMAL(10,2) NULL,
    invoice_approval_days      INT NULL,
    invoice_posting_hours      DECIMAL(10,2) NULL,
    invoice_posting_days       INT NULL,
    full_cycle_hours           DECIMAL(10,2) NULL,
    full_cycle_days            INT NULL,
    posting_to_payment_days    INT NULL,
    request_to_payment_days    INT NULL,
    CONSTRAINT PK_purchase_cycle_chain PRIMARY KEY NONCLUSTERED (id_company, chain_key)
  );
  CREATE CLUSTERED INDEX IX_purchase_cycle_chain_date ON dbo.purchase_cycle_chain (id_company, chain_date);
END;

IF OBJECT_ID(N'dbo.purchase_cycle_sync', N'U') IS NULL
  CREATE TABLE dbo.purchase_cycle_sync (
    id_company             INT           NOT NULL CONSTRAINT PK_purchase_cycle_sync PRIMARY KEY,
    sap_database           NVARCHAR(128) NULL,
    cursor_day             DATE          NULL,
    last_payment           INT           NOT NULL CONSTRAINT DF_purchase_cycle_sync_payment DEFAULT 0,
    refreshed_at           DATETIME2(0)  NULL,
    last_full_at           DATETIME2(0)  NULL,
    last_started_at        DATETIME2(0)  NULL,
    last_mode              VARCHAR(12)   NULL,
    last_calls             INT           NULL,
    last_changed_documents INT           NULL,
    last_changed_chains    INT           NULL,
    last_duration_ms       INT           NULL,
    last_error             NVARCHAR(400) NULL,
    last_error_at          DATETIME2(0)  NULL,
    lease_owner            VARCHAR(80)   NULL,
    lease_until            DATETIME2(0)  NULL
  );

DECLARE @tables INT = (SELECT COUNT(*) FROM sys.tables WHERE name IN (N'purchase_cycle_document', N'purchase_cycle_chain', N'purchase_cycle_sync'));
DECLARE @columns INT = (SELECT COUNT(*) FROM sys.columns WHERE object_id = OBJECT_ID(N'dbo.purchase_cycle_chain'));
IF @tables <> 3 OR @columns <> 53
BEGIN ROLLBACK TRANSACTION; THROW 53422, N'Validation failed. Nothing was changed.', 1; END;
COMMIT TRANSACTION;
SELECT @tables AS tables_ready, @columns AS chain_columns;
