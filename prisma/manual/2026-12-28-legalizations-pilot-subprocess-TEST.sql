-- Expense legalizations pilot: registers "/process/legalizations" next to "Facturas de Proveedor" and gives it to the pilot
-- owner for FARMALOGICA S.A. only. Testing only. It does not touch payment requests or payment scheduling.
-- Rollback: delete its subprocess_user_company rows and the subprocess row.
IF DB_NAME() <> 'KRONOSDB_PRUEBAS' BEGIN RAISERROR('Testing database only', 16, 1); RETURN; END
GO
IF NOT EXISTS (SELECT 1 FROM subprocess WHERE subprocess_url = '/process/legalizations')
  INSERT INTO subprocess (subprocess, id_process, subprocess_url)
  SELECT TOP 1 N'Legalizaciones de gastos (piloto)', id_process, '/process/legalizations'
  FROM subprocess WHERE subprocess_url = '/process/invoices';
GO
INSERT INTO subprocess_user_company (id_subprocess, id_company_user)
SELECT s.id_subprocess, cu.id_company_user
FROM subprocess s
CROSS JOIN company_user cu
JOIN [user] u ON u.id = cu.id_user
JOIN company c ON c.id_company = cu.id_company
WHERE s.subprocess_url = '/process/legalizations'
  AND u.email = 'nicolas.rivera@gsslatam.com'
  AND c.company = 'FARMALOGICA S.A.'
  AND NOT EXISTS (
    SELECT 1 FROM subprocess_user_company x WHERE x.id_subprocess = s.id_subprocess AND x.id_company_user = cu.id_company_user
  );
GO
