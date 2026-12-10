-- Attendance pilot rollback: drops the whole att schema in the testing database
IF DB_NAME() <> 'KRONOSDB_PRUEBAS' BEGIN RAISERROR('Solo PRUEBAS',16,1); RETURN; END
GO
DECLARE @s NVARCHAR(MAX)=N'';
SELECT @s += N'DROP TABLE att.' + QUOTENAME(name) + N';' FROM sys.tables WHERE schema_id=SCHEMA_ID('att');
EXEC(@s);
GO
IF SCHEMA_ID('att') IS NOT NULL DROP SCHEMA att;
GO
