// Projects and businesses (the initiatives table): staff add, edit, hide and remove them from Site content,
// finishing "CRUD on all tables" for the records the public site, the impact map and the field app are built on.
// - Adding and editing need content.edit; removing needs Admin and only works while nothing refers to the record
//   (field reports, stories, university records). Otherwise staff hide it, which keeps all history.
// - The web address (slug) never changes after creation, so links that people shared keep working.
// - Every change is audited.
const { randomUUID } = require('node:crypto');
const v = require('./validation');
const { audit } = require('./security');
const access = require('./access');

const fail = (message, status = 400) => Object.assign(new Error(message), { status });
const PILLAR_NAMES = { education: 'Education', 'basic-needs': 'Basic needs', 'job-creation': 'Job creation' };
const KINDS = { project: 'Project', business: 'Business' };

// Reads and checks the form. Coordinates are optional but must come as a pair inside the Solomon Islands area.
function fields(body) {
  const name = v.text(body.name, 'name', 120);
  const coordinate = (value, label, min, max) => {
    const text = String(value ?? '').trim();
    if (!text) return null;
    const number = Number(text);
    if (!Number.isFinite(number) || number < min || number > max)
      throw fail(`Enter a ${label} between ${min} and ${max}, or leave it blank.`);
    return Math.round(number * 100000) / 100000;
  };
  // Map points stay at project level; the Solomon Islands lie roughly 5–13°S and 155–171°E.
  const latitude = coordinate(body.public_latitude, 'latitude', -13, -5),
    longitude = coordinate(body.public_longitude, 'longitude', 155, 171);
  if ((latitude === null) !== (longitude === null))
    throw fail('Enter both a latitude and a longitude for the map point, or leave both blank.');
  const isDemo = body.is_demo === 'yes';
  if (!isDemo && /^example\b/i.test(name))
    throw fail(
      'Names starting with "Example" are for example records. Tick "This is an example" or use the real name.',
    );
  return {
    name,
    kind: v.choice(body.kind, Object.keys(KINDS), 'type'),
    pillar_id: v.choice(body.pillar_id, v.pillars, 'focus area'),
    summary: v.text(body.summary || '', 'description', body.kind === 'business' ? 400 : 600, false),
    locality: v.text(body.locality || '', 'place', 120, false),
    public_latitude: latitude,
    public_longitude: longitude,
    is_demo: isDemo,
    active: body.active === 'yes',
  };
}

async function list(db) {
  return db('initiatives as i')
    .leftJoin(
      db('field_entries')
        .select('initiative_id')
        .count('* as reports')
        .max('occurred_on as latest')
        .groupBy('initiative_id')
        .as('e'),
      'e.initiative_id',
      'i.id',
    )
    .select(
      'i.id',
      'i.slug',
      'i.name',
      'i.kind',
      'i.pillar_id',
      'i.locality',
      'i.is_demo',
      'i.active',
      'i.public_latitude',
      db.raw('coalesce(e.reports, 0)::int as reports'),
      'e.latest',
    )
    .orderBy([
      { column: 'i.active', order: 'desc' },
      { column: 'i.is_demo', order: 'asc' },
      { column: 'i.name', order: 'asc' },
    ]);
}

async function get(db, id) {
  const row = await db('initiatives')
    .where({ id: v.uuid(id) })
    .first();
  if (!row) throw fail('Project not found.', 404);
  return row;
}

async function editor(tx, actor, permission = 'content.edit') {
  const current = await access.current(tx, actor);
  if (!access.can(current, permission)) throw fail('Your role does not allow this action.', 403);
  return current;
}

async function create(db, actor, body) {
  const values = fields(body);
  return db.transaction(async (tx) => {
    await editor(tx, actor);
    const id = randomUUID();
    const slug = `${
      values.name
        .toLowerCase()
        .replace(/[^a-z0-9]+/g, '-')
        .replace(/^-|-$/g, '')
        .slice(0, 60) || 'project'
    }-${id.slice(0, 8)}`;
    await tx('initiatives').insert({ id, slug, ...values });
    await audit(tx, actor.id, 'initiative.created', 'initiative', id, {
      kind: values.kind,
      example: values.is_demo,
      active: values.active,
    });
    return id;
  });
}

async function update(db, actor, id, body) {
  const values = fields(body);
  return db.transaction(async (tx) => {
    await editor(tx, actor);
    const row = await tx('initiatives')
      .where({ id: v.uuid(id) })
      .forUpdate()
      .first();
    if (!row) throw fail('Project not found.', 404);
    if (
      values.kind !== row.kind &&
      ((await tx('field_entries').where({ initiative_id: row.id }).first('id')) ||
        (await tx('content_items').where({ initiative_id: row.id }).first('id')))
    )
      throw fail(
        'This record has reports or content history. Keep its type; hide it and create a new record if the type was wrong.',
      );
    // A published business profile owns its description; structural edits must not bypass publication.
    if (
      row.kind === 'business' &&
      (await tx('content_items')
        .where({ initiative_id: row.id, kind: 'business' })
        .whereNotNull('published_revision_id')
        .first('id'))
    )
      values.summary = row.summary;
    const changed = Object.keys(values).filter((key) => String(row[key] ?? '') !== String(values[key] ?? ''));
    if (!changed.length) return row;
    await tx('initiatives').where({ id: row.id }).update(values);
    await audit(tx, actor.id, 'initiative.updated', 'initiative', row.id, { changed });
    return { ...row, ...values };
  });
}

// Permanently removes a record nothing refers to. Anything with history must be hidden instead.
async function remove(db, actor, id) {
  return db.transaction(async (tx) => {
    if ((await access.current(tx, actor)).role !== 'admin')
      throw fail('Only an Admin can delete a project.', 403);
    const row = await tx('initiatives')
      .where({ id: v.uuid(id) })
      .forUpdate()
      .first();
    if (!row) throw fail('Project not found.', 404);
    try {
      await tx.transaction(async (sp) => {
        await sp('initiatives').where({ id: row.id }).delete();
      });
    } catch (error) {
      if (error.code === '23503')
        throw fail(
          `${row.name} has field reports or other records, so it can't be deleted. Untick "Show on the site" to hide it instead; its history stays.`,
          409,
        );
      throw error;
    }
    await audit(tx, actor.id, 'initiative.deleted', 'initiative', row.id, { name: row.name, kind: row.kind });
    return row;
  });
}

module.exports = { list, get, create, update, remove, fields, PILLAR_NAMES, KINDS };
