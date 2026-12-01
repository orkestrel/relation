# Resolution

Resolves raw relation strings, arrays, and descriptors into tagged `ResolvedRelation` records and enforces required arm fields.

## Reading

- Each row concludes `outcome` and `relationship` from `resolveRelation('target', value)`.
- `input` classifies the raw value shape (`string`, `array`, `descriptor`).
- `explicit` names `descriptor.relationship` when supplied, or `absent`.
- `detail` classifies field completeness or implicit inference precedence (`complete`, `incomplete`, `empty`, `throughAndBelongs`, `morphAndBelongs`, `belongsAndOne`).
- `state` is `holds` when the current implementation satisfies the rule.

## Axes

| column       | part      | from                                                                                                                          |
| ------------ | --------- | ----------------------------------------------------------------------------------------------------------------------------- |
| input        | condition | Raw input shape (`string`, `array`, `descriptor`)                                                                             |
| explicit     | condition | Explicit descriptor relationship (`absent`, `belongs`, `many`, `one`, `through`, `morph`)                                     |
| detail       | condition | Field completeness or precedence (`complete`, `incomplete`, `empty`, `throughAndBelongs`, `morphAndBelongs`, `belongsAndOne`) |
| outcome      | outcome   | Whether resolution succeeds or throws `INVALID` (`resolved`, `refused`)                                                       |
| relationship | outcome   | Resolved arm name or `absent` when refused (`belongs`, `many`, `one`, `through`, `morph`, `absent`)                           |

## Rules

| id            | input      | explicit | detail            | outcome  | relationship | why                                                                                  | state | today |
| ------------- | ---------- | -------- | ----------------- | -------- | ------------ | ------------------------------------------------------------------------------------ | ----- | ----- |
| resolution-1  | string     | absent   | complete          | resolved | belongs      | A plain string shorthand names a belongs foreign-key column.                         | holds |       |
| resolution-2  | array      | absent   | complete          | resolved | many         | A non-empty string array shorthand names a many foreign-key column.                  | holds |       |
| resolution-3  | array      | absent   | incomplete        | refused  | absent       | An empty array shorthand lacks its leading foreign-key column string.                | holds |       |
| resolution-4  | descriptor | absent   | empty             | refused  | absent       | An empty descriptor has neither an explicit relationship nor inferring fields.       | holds |       |
| resolution-5  | descriptor | belongs  | complete          | resolved | belongs      | An explicit belongs descriptor with column resolves to belongs.                      | holds |       |
| resolution-6  | descriptor | belongs  | incomplete        | refused  | absent       | An explicit belongs descriptor without column refuses.                               | holds |       |
| resolution-7  | descriptor | many     | complete          | resolved | many         | An explicit many descriptor with key resolves to many.                               | holds |       |
| resolution-8  | descriptor | many     | incomplete        | refused  | absent       | An explicit many descriptor without key refuses.                                     | holds |       |
| resolution-9  | descriptor | one      | complete          | resolved | one          | An explicit one descriptor with key resolves to one.                                 | holds |       |
| resolution-10 | descriptor | one      | incomplete        | refused  | absent       | An explicit one descriptor without key refuses.                                      | holds |       |
| resolution-11 | descriptor | through  | complete          | resolved | through      | An explicit through descriptor with through, source, and target resolves to through. | holds |       |
| resolution-12 | descriptor | through  | incomplete        | refused  | absent       | An explicit through descriptor missing source or target refuses.                     | holds |       |
| resolution-13 | descriptor | morph    | complete          | resolved | morph        | An explicit morph descriptor with key, tag, and label resolves to morph.             | holds |       |
| resolution-14 | descriptor | morph    | incomplete        | refused  | absent       | An explicit morph descriptor missing tag or label refuses.                           | holds |       |
| resolution-15 | descriptor | absent   | throughAndBelongs | resolved | through      | Implicit inference checks through fields before morph, belongs, and one.             | holds |       |
| resolution-16 | descriptor | absent   | morphAndBelongs   | resolved | morph        | Implicit inference checks morph fields before belongs and one.                       | holds |       |
| resolution-17 | descriptor | absent   | belongsAndOne     | resolved | belongs      | Implicit inference checks belongs column before one key.                             | holds |       |
| resolution-18 | descriptor | absent   | complete          | resolved | one          | Implicit inference falls back to one when only key is present.                       | holds |       |
