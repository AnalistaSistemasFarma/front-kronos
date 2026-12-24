-- PROD (KRONOSDB). Same script as TEST.
-- Manageable catalog for asset technical specifications (processor, RAM, storage).
-- Idempotent.

SET XACT_ABORT ON;
SET LOCK_TIMEOUT 5000;
BEGIN TRANSACTION;

IF OBJECT_ID(N'dbo.asset_spec_option', N'U') IS NULL
BEGIN
  CREATE TABLE dbo.asset_spec_option (
    id INT IDENTITY(1, 1) NOT NULL CONSTRAINT PK_asset_spec_option PRIMARY KEY,
    field_key NVARCHAR(30) NOT NULL,
    label NVARCHAR(120) NOT NULL,
    display_order INT NOT NULL CONSTRAINT DF_asset_spec_option_order DEFAULT (0),
    is_active BIT NOT NULL CONSTRAINT DF_asset_spec_option_active DEFAULT (1),
    created_at DATETIME2(0) NOT NULL CONSTRAINT DF_asset_spec_option_created DEFAULT (SYSUTCDATETIME()),
    updated_at DATETIME2(0) NOT NULL CONSTRAINT DF_asset_spec_option_updated DEFAULT (SYSUTCDATETIME()),
    CONSTRAINT CK_asset_spec_option_field_key CHECK (field_key IN (N'processor', N'ram', N'storage'))
  );
  CREATE UNIQUE INDEX UX_asset_spec_option_field_label
    ON dbo.asset_spec_option (field_key, label);
END

DECLARE @seed TABLE (field_key NVARCHAR(30), label NVARCHAR(120), display_order INT);
INSERT INTO @seed (field_key, label, display_order) VALUES
  (N'processor', N'INTEL CORE I3', 0),
  (N'processor', N'INTEL CORE I5', 1),
  (N'processor', N'INTEL I5 5TA (MENOR)', 2),
  (N'processor', N'INTEL I5 6TA', 3),
  (N'processor', N'INTEL I5 7MA', 4),
  (N'processor', N'INTEL I5 8VA', 5),
  (N'processor', N'INTEL I5 9VA', 6),
  (N'processor', N'INTEL I5 10MA', 7),
  (N'processor', N'INTEL I5 11VA', 8),
  (N'processor', N'INTEL I5 12VA', 9),
  (N'processor', N'INTEL ULTRA I5', 10),
  (N'processor', N'INTEL ULTRA I5 2DA', 11),
  (N'processor', N'INTEL CORE I7', 12),
  (N'processor', N'INTEL I7 5TA (MENOR)', 13),
  (N'processor', N'INTEL I7 6TA', 14),
  (N'processor', N'INTEL I7 7MA', 15),
  (N'processor', N'INTEL I7 8VA', 16),
  (N'processor', N'INTEL I7 9VA', 17),
  (N'processor', N'INTEL I7 10MA', 18),
  (N'processor', N'INTEL I7 11VA', 19),
  (N'processor', N'INTEL I7 12VA', 20),
  (N'processor', N'INTEL I7 13VA', 21),
  (N'processor', N'INTEL ULTRA I7', 22),
  (N'processor', N'INTEL ULTRA I7 2DA', 23),
  (N'processor', N'AMD RYZEN 3', 24),
  (N'processor', N'AMD RYZEN 5', 25),
  (N'processor', N'AMD RYZEN 7', 26),
  (N'processor', N'APPLE MAC OS', 27),
  (N'processor', N'INTEL XEON SILVER', 28),
  (N'processor', N'NO APLICA', 29),
  (N'ram', N'4 GB', 0),
  (N'ram', N'8 GB', 1),
  (N'ram', N'10 GB', 2),
  (N'ram', N'12 GB', 3),
  (N'ram', N'16 GB', 4),
  (N'ram', N'24 GB', 5),
  (N'ram', N'32 GB', 6),
  (N'ram', N'64 GB', 7),
  (N'ram', N'96 GB', 8),
  (N'ram', N'NO APLICA', 9),
  (N'storage', N'32 GB', 0),
  (N'storage', N'64 GB', 1),
  (N'storage', N'128 GB', 2),
  (N'storage', N'SSD 256 GB', 3),
  (N'storage', N'SSD 500 GB', 4),
  (N'storage', N'SSD 1 TB', 5),
  (N'storage', N'HDD 500 GB', 6),
  (N'storage', N'HDD 1 TB', 7),
  (N'storage', N'NO APLICA', 8);

INSERT INTO dbo.asset_spec_option (field_key, label, display_order, is_active)
SELECT s.field_key, s.label, s.display_order, 1
FROM @seed s
WHERE NOT EXISTS (
  SELECT 1 FROM dbo.asset_spec_option o
  WHERE o.field_key = s.field_key AND o.label = s.label
);

DECLARE @procCount INT = (SELECT COUNT(*) FROM dbo.asset_spec_option WHERE field_key = N'processor' AND is_active = 1);
DECLARE @ramCount INT = (SELECT COUNT(*) FROM dbo.asset_spec_option WHERE field_key = N'ram' AND is_active = 1);
DECLARE @storageCount INT = (SELECT COUNT(*) FROM dbo.asset_spec_option WHERE field_key = N'storage' AND is_active = 1);

IF @procCount < 30 OR @ramCount < 10 OR @storageCount < 9
BEGIN
  ROLLBACK TRANSACTION;
  THROW 53310, N'Validation failed: asset_spec_option seed counts are incomplete.', 1;
END

COMMIT TRANSACTION;

SELECT field_key, COUNT(*) AS active_count
FROM dbo.asset_spec_option
WHERE is_active = 1
GROUP BY field_key
ORDER BY field_key;
