-- Rollback for 2026-12-28-export-clarification-automation-TEST.sql / -PROD.sql (any database).
-- Removes the master table and the autofill/prefill configuration, takes the added columns out of
-- Planeación («¿Falta material?») and Productos (marking text, minimum shelf life), makes the Compras
-- delivery date required again and deactivates the added options (kept for the history of existing requests).
-- The Compras condition is NOT removed: it existed before this change.
SET XACT_ABORT ON;
SET NOCOUNT ON;
SET LOCK_TIMEOUT 5000;

BEGIN TRY
  BEGIN TRANSACTION;

  IF OBJECT_ID(N'dbo.export_customer_product', N'U') IS NOT NULL
    DROP TABLE dbo.export_customer_product;
  IF OBJECT_ID(N'dbo.export_customer_product_previous', N'U') IS NOT NULL
    DROP TABLE dbo.export_customer_product_previous;
  -- Prefill memory: generic, but only this flow uses prefill today.
  IF OBJECT_ID(N'dbo.request_form_table_prefill', N'U') IS NOT NULL
    DROP TABLE dbo.request_form_table_prefill;

  DECLARE @pc INT = (SELECT TOP 1 id FROM dbo.process_category WHERE process = N'Aclaración de la orden de compra - Exportaciones' ORDER BY id DESC);
  IF @pc IS NOT NULL
  BEGIN
    UPDATE dbo.process_form_field
       SET config_json = JSON_MODIFY(JSON_MODIFY(config_json, '$.autofill', NULL), '$.prefill', NULL)
     WHERE id_process_category = @pc AND ISJSON(config_json) = 1
       AND (JSON_QUERY(config_json, '$.autofill') IS NOT NULL OR JSON_QUERY(config_json, '$.prefill') IS NOT NULL);

    -- The customer field had no configuration before.
    UPDATE dbo.process_form_field SET config_json = NULL
     WHERE id_process_category = @pc AND field_label = N'Cliente' AND config_json = N'{}';

    UPDATE f
       SET config_json = JSON_MODIFY(f.config_json, '$.columns', JSON_QUERY(N'[' + ISNULL(STUFF((
             SELECT N',' + c.value
               FROM OPENJSON(f.config_json, '$.columns') c
              WHERE JSON_VALUE(c.value, '$.key') NOT IN (N'falta_material', N'texto_marcacion', N'vida_util_minima')
              ORDER BY CAST(c.[key] AS INT)
                FOR XML PATH(''), TYPE).value('.', 'NVARCHAR(MAX)'), 1, 1, N''), N'') + N']'))
      FROM dbo.process_form_field f
     WHERE f.id_process_category = @pc
       AND f.field_label IN (N'[Planeación] Inventario de materiales', N'Productos de la orden de compra')
       AND ISJSON(f.config_json) = 1
       AND (f.config_json LIKE N'%"falta_material"%' OR f.config_json LIKE N'%"texto_marcacion"%' OR f.config_json LIKE N'%"vida_util_minima"%');

    UPDATE f
       SET config_json = JSON_MODIFY(f.config_json, '$.columns', JSON_QUERY(N'[' + STUFF((
             SELECT N',' + CASE WHEN JSON_VALUE(c.value, '$.key') = N'fecha_entrega'
                                THEN JSON_MODIFY(c.value, '$.required', CAST(1 AS BIT)) ELSE c.value END
               FROM OPENJSON(f.config_json, '$.columns') c
              ORDER BY CAST(c.[key] AS INT)
                FOR XML PATH(''), TYPE).value('.', 'NVARCHAR(MAX)'), 1, 1, N'') + N']'))
      FROM dbo.process_form_field f
     WHERE f.id_process_category = @pc AND f.field_label = N'[Compras] Compra de material' AND ISJSON(f.config_json) = 1;

    UPDATE o SET active = 0
      FROM dbo.process_form_field_option o
      JOIN dbo.process_form_field f ON f.id = o.id_form_field
     WHERE f.id_process_category = @pc
       AND ((f.field_label = N'Incoterm' AND o.option_label = N'DDP')
         OR (f.field_label = N'País' AND o.option_label IN (N'Colombia', N'Costa Rica')));
  END

  COMMIT TRANSACTION;
END TRY
BEGIN CATCH
  IF @@TRANCOUNT > 0 ROLLBACK TRANSACTION;
  THROW;
END CATCH;
