-- TEST (KRONOSDB_PRUEBAS): sync pharmacovigilance select options to the full
-- Farmalogica.com Farmacovigilancia.html catalog. Does NOT delete options
-- (request_form_value may reference them): deactivates extras and upserts missing.
-- Idempotent per process name "Reporte de Evento Adverso (web)".

SET XACT_ABORT ON;
SET LOCK_TIMEOUT 5000;
BEGIN TRANSACTION;

DECLARE @processName NVARCHAR(200) = N'Reporte de Evento Adverso (web)';

IF NOT EXISTS (SELECT 1 FROM dbo.process_category WHERE process = @processName)
  THROW 53150, N'No pharmacovigilance web process found to sync.', 1;

/* Upsert options for one field: activate desired labels, insert missing, deactivate others. */
DECLARE @SyncOptions TABLE (id_form_field INT NOT NULL, option_label NVARCHAR(400) NOT NULL, display_order INT NOT NULL);

DECLARE @proc INT;
DECLARE proc_cursor CURSOR LOCAL FAST_FORWARD FOR
  SELECT id FROM dbo.process_category WHERE process = @processName ORDER BY id;
OPEN proc_cursor;
FETCH NEXT FROM proc_cursor INTO @proc;

WHILE @@FETCH_STATUS = 0
BEGIN
  DELETE FROM @SyncOptions;

  DECLARE @pais INT = (SELECT TOP 1 id FROM dbo.process_form_field WHERE id_process_category = @proc AND field_label = N'País' ORDER BY id);
  DECLARE @grupo INT = (SELECT TOP 1 id FROM dbo.process_form_field WHERE id_process_category = @proc AND field_label = N'Grupo etario' ORDER BY id);
  DECLARE @sexo INT = (SELECT TOP 1 id FROM dbo.process_form_field WHERE id_process_category = @proc AND field_label = N'Sexo' ORDER BY id);
  DECLARE @emb INT = (SELECT TOP 1 id FROM dbo.process_form_field WHERE id_process_category = @proc AND field_label = N'¿Está embarazada?' ORDER BY id);
  DECLARE @res INT = (SELECT TOP 1 id FROM dbo.process_form_field WHERE id_process_category = @proc AND field_label = N'Resultado del evento' ORDER BY id);
  DECLARE @ser INT = (SELECT TOP 1 id FROM dbo.process_form_field WHERE id_process_category = @proc AND field_label = N'¿Es un evento serio?' ORDER BY id);
  DECLARE @via INT = (SELECT TOP 1 id FROM dbo.process_form_field WHERE id_process_category = @proc AND field_label = N'Vía de administración' ORDER BY id);

  IF @pais IS NOT NULL
  BEGIN
    INSERT INTO @SyncOptions (id_form_field, option_label, display_order) VALUES
      (@pais, N'Bolivia', 0), (@pais, N'Chile', 1), (@pais, N'Costa Rica', 2), (@pais, N'Colombia', 3),
      (@pais, N'Ecuador', 4), (@pais, N'El Salvador', 5), (@pais, N'Guatemala', 6), (@pais, N'Honduras', 7),
      (@pais, N'México', 8), (@pais, N'Nicaragua', 9), (@pais, N'Panamá', 10), (@pais, N'Perú', 11),
      (@pais, N'Uruguay', 12), (@pais, N'Venezuela', 13), (@pais, N'Otro', 14);
  END

  IF @grupo IS NOT NULL
  BEGIN
    INSERT INTO @SyncOptions (id_form_field, option_label, display_order) VALUES
      (@grupo, N'Recién nacido', 0), (@grupo, N'Infante', 1), (@grupo, N'Niño', 2),
      (@grupo, N'Adolescente', 3), (@grupo, N'Adulto', 4), (@grupo, N'Adulto mayor', 5);
  END

  IF @sexo IS NOT NULL
  BEGIN
    INSERT INTO @SyncOptions (id_form_field, option_label, display_order) VALUES
      (@sexo, N'Masculino', 0), (@sexo, N'Femenino', 1), (@sexo, N'Otro', 2), (@sexo, N'No especificado', 3);
  END

  IF @emb IS NOT NULL
  BEGIN
    INSERT INTO @SyncOptions (id_form_field, option_label, display_order) VALUES
      (@emb, N'No', 0), (@emb, N'Sí', 1), (@emb, N'No aplica', 2);
  END

  IF @res IS NOT NULL
  BEGIN
    INSERT INTO @SyncOptions (id_form_field, option_label, display_order) VALUES
      (@res, N'Recuperado', 0), (@res, N'En curso', 1), (@res, N'En recuperación', 2),
      (@res, N'No recuperado', 3), (@res, N'Fatal', 4), (@res, N'Desconocido', 5);
  END

  IF @ser IS NOT NULL
  BEGIN
    INSERT INTO @SyncOptions (id_form_field, option_label, display_order) VALUES
      (@ser, N'No', 0),
      (@ser, N'Causa la muerte', 1),
      (@ser, N'Hospitalización o prolongación de la misma', 2),
      (@ser, N'Discapacidad o incapacidad/aumento de la misma/empeoramiento', 3),
      (@ser, N'Pone en peligro/amenaza para la vida', 4),
      (@ser, N'Es causa de alteraciones o malformaciones en el recién nacido', 5),
      (@ser, N'Desconocido', 6);
  END

  IF @via IS NOT NULL
  BEGIN
    INSERT INTO @SyncOptions (id_form_field, option_label, display_order) VALUES
      (@via, N'Oral', 0), (@via, N'Intramuscular', 1), (@via, N'Intravenosa', 2),
      (@via, N'Subcutánea', 3), (@via, N'Tópica', 4), (@via, N'Inhalatoria', 5),
      (@via, N'Rectal', 6), (@via, N'Oftálmica', 7), (@via, N'Ótica', 8),
      (@via, N'Nasal', 9), (@via, N'Transdérmica', 10), (@via, N'Otra', 11);
  END

  -- Insert missing desired options
  INSERT INTO dbo.process_form_field_option (id_form_field, option_label, active, display_order)
  SELECT s.id_form_field, s.option_label, 1, s.display_order
  FROM @SyncOptions s
  WHERE NOT EXISTS (
    SELECT 1 FROM dbo.process_form_field_option o
    WHERE o.id_form_field = s.id_form_field AND o.option_label = s.option_label
  );

  -- Activate + reorder desired
  UPDATE o
     SET o.active = 1, o.display_order = s.display_order
  FROM dbo.process_form_field_option o
  INNER JOIN @SyncOptions s ON s.id_form_field = o.id_form_field AND s.option_label = o.option_label;

  -- Deactivate options not in the desired set (only for fields we synced)
  UPDATE o
     SET o.active = 0
  FROM dbo.process_form_field_option o
  WHERE o.id_form_field IN (SELECT DISTINCT id_form_field FROM @SyncOptions)
    AND NOT EXISTS (
      SELECT 1 FROM @SyncOptions s
      WHERE s.id_form_field = o.id_form_field AND s.option_label = o.option_label
    );

  IF NOT EXISTS (
    SELECT 1 FROM dbo.process_form_field
    WHERE id_process_category = @proc AND field_label = N'Especifique otra vía de administración'
  )
  BEGIN
    DECLARE @viaOrder INT = ISNULL((SELECT display_order FROM dbo.process_form_field WHERE id = @via), 19);
    INSERT INTO dbo.process_form_field (id_process_category, field_label, field_type, required, active, display_order, editable)
    VALUES (@proc, N'Especifique otra vía de administración', N'text', 0, 1, @viaOrder + 1, 0);
  END

  UPDATE dbo.process_form_field
     SET field_label = N'Nombre completo del reportante'
   WHERE id_process_category = @proc AND field_label = N'Nombre del reportante';

  UPDATE dbo.process_form_field
     SET field_label = N'Diluyente/solvente de reconstitución/dilución (si aplica)'
   WHERE id_process_category = @proc
     AND field_label IN (N'Diluyente / solvente (si aplica)', N'Diluyente/solvente (si aplica)');

  FETCH NEXT FROM proc_cursor INTO @proc;
END

CLOSE proc_cursor;
DEALLOCATE proc_cursor;

-- Validation: every synced process must keep active country options and the
-- "other route" text field. Otherwise roll back the whole sync.
DECLARE @badProcesses INT = (
  SELECT COUNT(*)
  FROM dbo.process_category pc
  WHERE pc.process = @processName
    AND (
      NOT EXISTS (
        SELECT 1 FROM dbo.process_form_field_option o
        INNER JOIN dbo.process_form_field f ON f.id = o.id_form_field
        WHERE f.id_process_category = pc.id AND f.field_label = N'País' AND o.active = 1
      )
      OR NOT EXISTS (
        SELECT 1 FROM dbo.process_form_field f
        WHERE f.id_process_category = pc.id AND f.field_label = N'Especifique otra vía de administración'
      )
    )
);
IF @badProcesses > 0
BEGIN
  ROLLBACK TRANSACTION;
  THROW 53151, N'Validation failed: pharmacovigilance options sync incomplete.', 1;
END

COMMIT TRANSACTION;

SELECT pc.id AS process_id,
       pc.process,
       (SELECT COUNT(*) FROM dbo.process_form_field f WHERE f.id_process_category = pc.id AND f.active = 1) AS fields,
       (SELECT COUNT(*) FROM dbo.process_form_field_option o
         INNER JOIN dbo.process_form_field f ON f.id = o.id_form_field
        WHERE f.id_process_category = pc.id AND o.active = 1) AS active_options,
       (SELECT COUNT(*) FROM dbo.process_form_field_option o
         INNER JOIN dbo.process_form_field f ON f.id = o.id_form_field
        WHERE f.id_process_category = pc.id AND f.field_label = N'País' AND o.active = 1) AS country_options
FROM dbo.process_category pc
WHERE pc.process = @processName
ORDER BY pc.id;
