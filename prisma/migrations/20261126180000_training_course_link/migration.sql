/*
  Migration: SGC · TRAINING WITH A FORMACIÓN COURSE (2026-11-26; meeting of Nicolás Rivera with Juan Mora on 2026-11-23:
  the course is set up first in Formación and then chosen in the document request).
  Table in dbo (does not touch the validated sgc schema). ADDITIVE and IDEMPOTENT. ⚠️ BEFORE the code.

  DDL-BLOCK-START (the TEST and PROD manual scripts repeat this block verbatim;
  lib/sgc/__tests__/trainingCourse.test.ts checks they stay equal).
*/

SET XACT_ABORT ON;

-- Training course of an SGC request's training (table in dbo, OUTSIDE the validated sgc schema).
IF OBJECT_ID(N'dbo.sgc_training_course', N'U') IS NULL
BEGIN
  CREATE TABLE [dbo].[sgc_training_course] (
    [id_training] INT NOT NULL,
    [course_id] INT NOT NULL,
    [linked_by] NVARCHAR(255) NOT NULL,
    [linked_at] DATETIME2 NOT NULL CONSTRAINT [sgc_training_course_linked_at_df] DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT [sgc_training_course_pkey] PRIMARY KEY CLUSTERED ([id_training])
  );
  CREATE NONCLUSTERED INDEX [sgc_training_course_course_id_idx] ON [dbo].[sgc_training_course]([course_id]);
END;

/* DDL-BLOCK-END */
