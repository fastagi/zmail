import { describe, expect, it } from 'vitest';

import { extractPackageTracking } from '@/features/mailbox/utils/package-tracking';

describe('extractPackageTracking', () => {
  it('links a UPS number to the UPS tracking page', () => {
    const parcel = extractPackageTracking(
      'Your order has shipped',
      'Tracking number: 1Z999AA10123456784',
      ''
    );
    expect(parcel).toEqual({
      carrier: 'UPS',
      number: '1Z999AA10123456784',
      url: 'https://www.ups.com/track?tracknum=1Z999AA10123456784',
    });
  });

  it('reads a USPS number', () => {
    const parcel = extractPackageTracking('Shipped', 'USPS tracking 9400111899223397760000', '');
    expect(parcel?.carrier).toBe('USPS');
  });

  it('needs the carrier name before treating plain digits as FedEx or DHL', () => {
    expect(extractPackageTracking('Shipped', 'Order 123456789012 is on its way', '')).toBeNull();
    expect(extractPackageTracking('Shipped via FedEx', 'Tracking: 123456789012', '')?.carrier).toBe(
      'FedEx'
    );
    expect(extractPackageTracking('DHL shipment', 'Waybill 1234567890', '')?.carrier).toBe('DHL');
  });

  it('reads an SF Express waybill in a Chinese notice', () => {
    const parcel = extractPackageTracking('\u60a8\u7684\u5feb\u9012', '\u8fd0\u5355\u53f7 SF1234567890123', '');
    expect(parcel?.carrier).toBe('SF Express');
    expect(parcel?.number).toBe('SF1234567890123');
  });

  it("prefers the sender's own Track link", () => {
    const html =
      '<p>Shipped! Tracking 1Z999AA10123456784</p><a href="https://shop.example/orders/9/track">Track your package</a>';
    expect(extractPackageTracking('Shipped', '', html)).toEqual({
      carrier: 'UPS',
      number: '1Z999AA10123456784',
      url: 'https://shop.example/orders/9/track',
    });
  });

  it('uses a sender link alone when no number is visible', () => {
    const html =
      '<p>Your shipment is on its way.</p><a href="https://shop.example/t/1">Track order</a>';
    expect(extractPackageTracking('Update', '', html)).toEqual({
      carrier: null,
      number: null,
      url: 'https://shop.example/t/1',
    });
  });

  it('ignores mail that is not a shipping notice', () => {
    expect(extractPackageTracking('Invoice', 'Ref 1Z999AA10123456784', '')).toBeNull();
  });
});
