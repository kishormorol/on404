import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { fileURLToPath } from 'node:url';
import { findFrontendHintsForResource, scanFrontendSource } from '../src/scanner.ts';

describe('Frontend X-Ray scanner', () => {
  test('extracts TypeScript interfaces, SQL types, and dynamic fetch patterns from example app', () => {
    const srcDir = fileURLToPath(new URL('../examples/invoice-app/src', import.meta.url));
    const ctx = scanFrontendSource(srcDir, '/api');

    assert.equal(ctx.scannedFiles, 2);
    assert.ok(ctx.types.Invoice, 'should extract Invoice interface');
    assert.ok(ctx.types.Customer, 'should extract Customer interface');

    const invFields = new Map(ctx.types.Invoice.map((f) => [f.name, f]));
    assert.equal(invFields.get('amountCents')?.sqlType, 'INTEGER');
    assert.equal(invFields.get('clientName')?.sqlType, 'TEXT');
    assert.equal(invFields.get('dueDate')?.sqlType, 'TEXT');

    const custFields = new Map(ctx.types.Customer.map((f) => [f.name, f]));
    assert.equal(custFields.get('active')?.sqlType, 'BOOLEAN');

    const { hints, fields } = findFrontendHintsForResource(ctx, '/api/invoices', 'invoices');
    assert.ok(hints.length >= 3, 'should detect list, create, pay, delete invoice calls');
    assert.ok(
      hints.some((h) => h.pattern === '/api/invoices/:id/pay' && h.methods.includes('POST')),
      'should detect template literal POST /api/invoices/:id/pay',
    );
    assert.ok(fields.some((f) => f.name === 'invoiceNumber'));
    assert.ok(fields.some((f) => f.name === 'amountCents'));
  });

  test('handles missing directory gracefully without throwing', () => {
    const ctx = scanFrontendSource('/tmp/does-not-exist-on404-xyz', '/api');
    assert.equal(ctx.scannedFiles, 0);
    assert.equal(ctx.endpoints.length, 0);
  });
});
