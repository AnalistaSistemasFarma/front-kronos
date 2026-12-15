-- Attendance pilot: register the "/process/attendance" module under Talento Humano (id_process 17) so it can be assigned
-- in Administration > Users. Testing only. Rollback: delete its subprocess_user_company rows and the subprocess row.
IF DB_NAME() <> 'KRONOSDB_PRUEBAS' BEGIN RAISERROR('Testing database only', 16, 1); RETURN; END
GO
IF NOT EXISTS (SELECT 1 FROM subprocess WHERE subprocess_url = '/process/attendance')
  INSERT INTO subprocess (subprocess, id_process, subprocess_url) VALUES (N'Asistencia (piloto)', 17, '/process/attendance');
GO
