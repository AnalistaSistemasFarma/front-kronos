import { describe, expect, it, vi } from 'vitest';

vi.mock('../../orion/internalTasks', () => ({ orionInternalTaskSql: () => '(1 = 0)' }));

import { fieldEditState, normalizeEditScope } from '../fieldEditScope';
import { planReroute } from '../rerouteConditionalTasks';

// GSS contracts pilot: step 20 = review, step 40 = drafting; amount field 50 (1 low, 2 high).
const templates = [
  { id_task: 10, display_order: 10 },
  { id_task: 20, display_order: 20 },
  { id_task: 21, display_order: 20 },
  { id_task: 30, display_order: 30 },
  { id_task: 40, display_order: 40 },
  { id_task: 41, display_order: 40 },
];
const conditions = [
  { id_task: 20, id_option: 1, id_form_field: 50 },
  { id_task: 21, id_option: 2, id_form_field: 50 },
  { id_task: 40, id_option: 1, id_form_field: 50 },
  { id_task: 41, id_option: 2, id_form_field: 50 },
];
const plan = (option: number, instances: { id: number; id_task: number; id_status: number }[], changedFields = [50]) =>
  planReroute({ templates, conditions, selectedOptions: [option], changedFields, instances });

describe('planReroute', () => {
  it('moves the open review to the twin of the same step', () => {
    expect(plan(2, [{ id: 100, id_task: 20, id_status: 4 }])).toEqual([{ fromTask: 20, toTask: 21, instanceIds: [100] }]);
    expect(plan(1, [{ id: 100, id_task: 21, id_status: 4 }])).toEqual([{ fromTask: 21, toTask: 20, instanceIds: [100] }]);
  });

  it('does nothing when the condition is still met or the open task has no condition', () => {
    expect(plan(1, [{ id: 100, id_task: 20, id_status: 4 }])).toEqual([]);
    expect(plan(2, [{ id: 100, id_task: 10, id_status: 4 }])).toEqual([]);
  });

  it('never touches closed tasks', () => {
    expect(plan(2, [{ id: 100, id_task: 20, id_status: 2 }, { id: 101, id_task: 30, id_status: 4 }])).toEqual([]);
  });

  it('keeps the open task when the twin was already approved', () => {
    expect(plan(1, [{ id: 100, id_task: 20, id_status: 2 }, { id: 101, id_task: 21, id_status: 4 }])).toEqual([]);
  });

  it('ignores changes in fields that do not route the task', () => {
    expect(plan(2, [{ id: 100, id_task: 20, id_status: 4 }], [99])).toEqual([]);
  });

  it('does nothing without a twin for the new value', () => {
    expect(plan(3, [{ id: 100, id_task: 20, id_status: 4 }])).toEqual([]);
  });
});

describe('fieldEditState', () => {
  it('keeps the previous behavior for scope anyone', () => {
    expect(fieldEditState({ editable: 1, edit_scope: 'anyone', locked: true }, false)).toEqual({ editable: true, locked: true });
    expect(fieldEditState({ editable: 1, edit_scope: null, locked: 0 }, false)).toEqual({ editable: true, locked: false });
  });

  it('reviewer: only with an open task, and never locked', () => {
    expect(fieldEditState({ editable: 1, edit_scope: 'reviewer', locked: true }, true)).toEqual({ editable: true, locked: false });
    expect(fieldEditState({ editable: 1, edit_scope: 'reviewer', locked: false }, false)).toEqual({ editable: false, locked: false });
    expect(fieldEditState({ editable: 0, edit_scope: 'reviewer', locked: false }, true)).toEqual({ editable: false, locked: false });
  });

  it('treats unknown scopes as anyone', () => {
    expect(normalizeEditScope('other')).toBe('anyone');
  });
});
