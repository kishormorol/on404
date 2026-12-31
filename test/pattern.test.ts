import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { isLikelyIdSegment, normalizeRoutePattern, shouldInterceptPath } from '../src/pattern.ts';

describe('pattern normalization & interception', () => {
  test('shouldInterceptPath ignores dashboard, static assets, and non-api routes', () => {
    assert.equal(shouldInterceptPath('/_404', '/api'), false);
    assert.equal(shouldInterceptPath('/_404/api/state', '/api'), false);
    assert.equal(shouldInterceptPath('/favicon.ico', '/api'), false);
    assert.equal(shouldInterceptPath('/robots.txt', '/api'), false);
    assert.equal(shouldInterceptPath('/api/logo.png', '/api'), false);
    assert.equal(shouldInterceptPath('/@vite/client', '/api'), false);
    assert.equal(shouldInterceptPath('/about', '/api'), false);

    assert.equal(shouldInterceptPath('/api/invoices', '/api'), true);
    assert.equal(shouldInterceptPath('/api/invoices/42?status=paid', '/api'), true);
    assert.equal(shouldInterceptPath('/v1/orders', '/v1'), true);
  });

  test('isLikelyIdSegment recognizes numeric, UUID, ObjectId, and prefixed IDs', () => {
    assert.equal(isLikelyIdSegment('42'), true);
    assert.equal(isLikelyIdSegment('550e8400-e29b-41d4-a716-446655440000'), true);
    assert.equal(isLikelyIdSegment('507f1f77bcf86cd799439011'), true);
    assert.equal(isLikelyIdSegment('inv_98765'), true);

    assert.equal(isLikelyIdSegment('invoices'), false);
    assert.equal(isLikelyIdSegment('overdue'), false);
    assert.equal(isLikelyIdSegment('login'), false);
  });

  test('normalizeRoutePattern collapses dynamic IDs and extracts sub-actions', () => {
    const col = normalizeRoutePattern('/api/invoices');
    assert.equal(col.resource, 'invoices');
    assert.equal(col.basePath, '/api/invoices');
    assert.equal(col.normalizedPath, '/api/invoices');
    assert.equal(col.isCollection, true);

    const item = normalizeRoutePattern('/api/invoices/42');
    assert.equal(item.resource, 'invoices');
    assert.equal(item.basePath, '/api/invoices');
    assert.equal(item.normalizedPath, '/api/invoices/:id');
    assert.deepEqual(item.params, ['id']);
    assert.equal(item.isCollection, false);

    const action = normalizeRoutePattern('/api/invoices/42/pay');
    assert.equal(action.basePath, '/api/invoices');
    assert.equal(action.normalizedPath, '/api/invoices/:id/pay');
    assert.equal(action.subAction, 'pay');

    const versioned = normalizeRoutePattern('/api/v1/customers/usr_ab12cd');
    assert.equal(versioned.resource, 'customers');
    assert.equal(versioned.basePath, '/api/v1/customers');
    assert.equal(versioned.normalizedPath, '/api/v1/customers/:id');
  });

  test('normalizeRoutePattern matches frontend template patterns when available', () => {
    const norm = normalizeRoutePattern('/api/teams/acme-core/members', '/api', [
      {
        rawPath: '/api/teams/${teamSlug}/members',
        pattern: '/api/teams/:teamSlug/members',
        methods: ['GET'],
        sourceFile: 'api.ts',
        line: 10,
        fields: [],
        snippet: '',
      },
    ]);
    assert.equal(norm.normalizedPath, '/api/teams/:teamslug/members');
    assert.equal(norm.basePath, '/api/teams');
    assert.equal(norm.subAction, 'members');
  });
});
