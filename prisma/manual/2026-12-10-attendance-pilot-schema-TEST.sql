-- Piloto Asistencia (reemplazo de CronoSeg) - esquema att en KRONOSDB_PRUEBAS
-- Espejo fiel de las tablas de CronoSeg que usan las pantallas del piloto, con nombres en inglés.
-- Los id son los mismos de CronoSeg (legacy) para poder comparar 1 a 1.
-- Idempotente: crea solo lo que no existe. Reversa: piloto-att-99-rollback.sql
IF DB_NAME() <> 'KRONOSDB_PRUEBAS' BEGIN RAISERROR('Solo PRUEBAS',16,1); RETURN; END
GO
IF SCHEMA_ID('att') IS NULL EXEC('CREATE SCHEMA att');
GO
IF OBJECT_ID('att.Company') IS NULL
CREATE TABLE att.Company (id INT NOT NULL PRIMARY KEY, code NVARCHAR(50) NULL, name NVARCHAR(200) NULL, taxId NVARCHAR(50) NULL, active BIT NOT NULL DEFAULT 1);
GO
IF OBJECT_ID('att.OrgUnit') IS NULL
CREATE TABLE att.OrgUnit (
  kind VARCHAR(20) NOT NULL, -- dependency, department, area, division, costCenter, city, group, position
  id INT NOT NULL, companyId INT NULL, code NVARCHAR(50) NULL, name NVARCHAR(200) NULL, email NVARCHAR(255) NULL, active BIT NOT NULL DEFAULT 1,
  CONSTRAINT PK_att_OrgUnit PRIMARY KEY (kind, id));
GO
IF OBJECT_ID('att.EmployeeOrgUnit') IS NULL
CREATE TABLE att.EmployeeOrgUnit (kind VARCHAR(20) NOT NULL, orgUnitId INT NOT NULL, employeeId INT NOT NULL,
  CONSTRAINT PK_att_EmployeeOrgUnit PRIMARY KEY (kind, orgUnitId, employeeId));
GO
IF OBJECT_ID('att.Lookup') IS NULL
CREATE TABLE att.Lookup (kind VARCHAR(30) NOT NULL, id INT NOT NULL, code NVARCHAR(50) NULL, name NVARCHAR(200) NULL, extra NVARCHAR(50) NULL,
  CONSTRAINT PK_att_Lookup PRIMARY KEY (kind, id));
GO
IF OBJECT_ID('att.Employee') IS NULL
CREATE TABLE att.Employee (
  id INT NOT NULL PRIMARY KEY, code NVARCHAR(50) NULL, cardCode NVARCHAR(50) NULL, dependencyId INT NULL,
  identificationTypeId INT NULL, identification NVARCHAR(50) NULL, firstName NVARCHAR(100) NULL, lastName NVARCHAR(100) NULL,
  fullName NVARCHAR(200) NULL, email NVARCHAR(255) NULL, hireDate DATE NULL, retireDate DATE NULL, active BIT NOT NULL DEFAULT 1,
  positionId INT NULL, birthDate DATE NULL, genderId INT NULL, contractTypeId INT NULL, employeeStatusId INT NULL,
  payTypeId INT NULL, payFormId INT NULL, retireReasonId INT NULL, earnsOvertime BIT NULL,
  modifiedAt DATETIME2 NULL, modifiedBy NVARCHAR(100) NULL);
GO
IF OBJECT_ID('att.Shift') IS NULL
CREATE TABLE att.Shift (id INT NOT NULL PRIMARY KEY, companyId INT NULL, code NVARCHAR(50) NULL, name NVARCHAR(200) NULL,
  shiftTypeId INT NULL, startTime NCHAR(5) NULL, endTime NCHAR(5) NULL, theoretical NCHAR(5) NULL, crossesMidnight BIT NULL, active BIT NOT NULL DEFAULT 1);
GO
IF OBJECT_ID('att.Novelty') IS NULL
CREATE TABLE att.Novelty (id INT NOT NULL PRIMARY KEY, companyId INT NULL, code NVARCHAR(50) NULL, exportCode NVARCHAR(50) NULL,
  name NVARCHAR(200) NULL, absenceTypeId INT NULL, maxHours DECIMAL(10,2) NULL, requiresPunch BIT NULL, exportable BIT NULL, active BIT NOT NULL DEFAULT 1);
GO
IF OBJECT_ID('att.Concept') IS NULL
CREATE TABLE att.Concept (id INT NOT NULL PRIMARY KEY, companyId INT NULL, code NVARCHAR(50) NULL, expression NVARCHAR(200) NULL,
  name NVARCHAR(200) NULL, payrollCode NVARCHAR(200) NULL, exported BIT NULL, sortOrder INT NULL, active BIT NOT NULL DEFAULT 1);
GO
IF OBJECT_ID('att.PunchFunction') IS NULL
CREATE TABLE att.PunchFunction (id INT NOT NULL PRIMARY KEY, code NVARCHAR(50) NULL, representation NVARCHAR(10) NULL, name NVARCHAR(200) NULL, active BIT NOT NULL DEFAULT 1);
GO
IF OBJECT_ID('att.Clock') IS NULL
CREATE TABLE att.Clock (id INT NOT NULL PRIMARY KEY, code NVARCHAR(50) NULL, name NVARCHAR(200) NULL, vendor NVARCHAR(50) NULL, active BIT NOT NULL DEFAULT 1);
GO
IF OBJECT_ID('att.Punch') IS NULL
CREATE TABLE att.Punch (
  id BIGINT NOT NULL PRIMARY KEY, employeeId INT NOT NULL, punchedAt DATETIME2 NOT NULL, shiftId INT NULL, functionId INT NULL,
  noveltyId INT NULL, clockCode NVARCHAR(50) NULL, mode NVARCHAR(10) NULL, costCenterId INT NULL, modifiedBy NVARCHAR(100) NULL,
  action INT NULL, workDayId BIGINT NULL, cardCode NVARCHAR(50) NULL, createdAt DATETIME2 NULL, originalPunchedAt DATETIME2 NULL);
GO
IF NOT EXISTS (SELECT 1 FROM sys.indexes WHERE name='IX_att_Punch_date') CREATE INDEX IX_att_Punch_date ON att.Punch (punchedAt, employeeId);
GO
IF OBJECT_ID('att.ShiftSchedule') IS NULL
CREATE TABLE att.ShiftSchedule (
  id INT NOT NULL PRIMARY KEY, employeeId INT NOT NULL, workDate DATE NOT NULL, shift1Id INT NULL, shift2Id INT NULL,
  costCenterId INT NULL, effectId INT NULL, absence NVARCHAR(50) NULL, minutes DECIMAL(10,2) NULL, hoursText NVARCHAR(20) NULL,
  modifiedAt DATETIME2 NULL, modifiedBy NVARCHAR(100) NULL);
GO
IF NOT EXISTS (SELECT 1 FROM sys.indexes WHERE name='IX_att_ShiftSchedule_date') CREATE INDEX IX_att_ShiftSchedule_date ON att.ShiftSchedule (workDate, employeeId);
GO
IF OBJECT_ID('att.AbsenceSchedule') IS NULL
CREATE TABLE att.AbsenceSchedule (
  id INT NOT NULL PRIMARY KEY, employeeId INT NOT NULL, workDate DATE NOT NULL, noveltyId INT NULL, hours NVARCHAR(20) NULL,
  shiftId INT NULL, fromAt DATETIME2 NULL, toAt DATETIME2 NULL, absenceCode NVARCHAR(50) NULL, description NVARCHAR(500) NULL,
  modifiedAt DATETIME2 NULL, modifiedBy NVARCHAR(100) NULL);
GO
IF OBJECT_ID('att.Overtime') IS NULL
CREATE TABLE att.Overtime (
  id BIGINT NOT NULL PRIMARY KEY, employeeId INT NOT NULL, workDayId BIGINT NULL, startAt DATETIME2 NULL, endAt DATETIME2 NULL,
  shiftId INT NULL, minutes INT NULL, approvalTypeId INT NULL, conceptId INT NULL, supervisorId INT NULL, authorizedAt DATETIME2 NULL,
  reasonId INT NULL, costCenterId INT NULL, overtimeMinutes INT NULL, hoursText NVARCHAR(20) NULL, note NVARCHAR(1000) NULL,
  modifiedAt DATETIME2 NULL, modifiedBy NVARCHAR(100) NULL, preApprovedAt DATETIME2 NULL, preApprovedBy NVARCHAR(100) NULL,
  approvedBy NVARCHAR(100) NULL, dateKey INT NULL);
GO
IF NOT EXISTS (SELECT 1 FROM sys.indexes WHERE name='IX_att_Overtime_start') CREATE INDEX IX_att_Overtime_start ON att.Overtime (startAt, employeeId);
GO
IF OBJECT_ID('att.WorkDay') IS NULL
CREATE TABLE att.WorkDay (
  id BIGINT NOT NULL PRIMARY KEY, employeeId INT NOT NULL, inAt DATETIME2 NULL, outAt DATETIME2 NULL, shiftId INT NULL,
  workMinutes INT NULL, shiftMinutes INT NULL, overtimeMinutes INT NULL, lateMinutes INT NULL, noveltyId INT NULL,
  breakMinutes INT NULL, error NVARCHAR(200) NULL, overtimeAuthorized BIT NULL);
GO
IF OBJECT_ID('att.Calculation') IS NULL
CREATE TABLE att.Calculation (
  id INT NOT NULL PRIMARY KEY, employeeId INT NOT NULL, workDayId BIGINT NULL, dateKey INT NULL, dayTypeId INT NULL,
  fromTime NVARCHAR(10) NULL, toTime NVARCHAR(10) NULL, conceptId INT NULL, hoursText NVARCHAR(20) NULL, minutes INT NULL,
  shiftId INT NULL, costCenterId INT NULL, overtimeId BIGINT NULL, modifiedAt DATETIME2 NULL, modifiedBy NVARCHAR(100) NULL);
GO
IF OBJECT_ID('att.Period') IS NULL
CREATE TABLE att.Period (id INT NOT NULL PRIMARY KEY, code NVARCHAR(50) NULL, name NVARCHAR(200) NULL, startDate DATE NULL, endDate DATE NULL,
  companyId INT NULL, closed BIT NULL, closesAt DATETIME2 NULL, active BIT NOT NULL DEFAULT 1);
GO
IF OBJECT_ID('att.Holiday') IS NULL
CREATE TABLE att.Holiday (holidayDate DATE NOT NULL PRIMARY KEY, name NVARCHAR(200) NULL);
GO
IF OBJECT_ID('att.SyncLog') IS NULL
CREATE TABLE att.SyncLog (id INT IDENTITY PRIMARY KEY, tableName NVARCHAR(50) NOT NULL, rowsLoaded INT NOT NULL, sourceFrom DATE NULL, sourceTo DATE NULL, loadedAt DATETIME2 NOT NULL DEFAULT SYSUTCDATETIME());
GO
PRINT 'Esquema att listo';
