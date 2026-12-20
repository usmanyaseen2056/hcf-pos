/**
 * The client's Terms & Conditions, word for word (client 2026-12-12; new wording 2026-12-20). Only the DEFAULT text of
 * Settings → Business & invoice: the Owner can edit it there. It is printed, nothing else: no rule
 * of the system (returns, payments, deliveries) reads it.
 *
 * A first line followed by an empty line is printed as a bold heading.
 */
export const DEFAULT_TERMS_TEXT =
  'TERMS & CONDITIONS – HOME COMFORT FURNITURE INC.\n\n' +
  'Thank you for choosing Home Comfort Furniture! Full payment is required before pickup or delivery. Delivery times are estimates. Customers are responsible for measurements, fit and accessibility. Failed deliveries may incur additional charges. Inspect items at pickup. HCF is not responsible for damage caused by customer handling or transportation. Report visible damage or missing items in writing immediately upon delivery with photos. Minor colour and finish variations are normal. Packaging disposal is excluded unless agreed in writing. No store warranty unless stated in writing. Electric fireplaces are excluded from store warranty. Manufacturer warranty terms apply. Floor models and clearance items are sold as-is and may have scratches or minor imperfections. All sales are final. No refunds, exchanges or cancellations for change of mind. Deposits and special orders are non-refundable upon customer cancellation. By purchasing, customers accept these terms. Statutory consumer rights remain protected. Thank you for supporting our locally owned Calgary business!';

/**
 * The previous default (2026-12-12, with the full stop of 2026-12-16). A shop whose Settings still
 * hold exactly this text gets the new wording; an Owner's own text is never changed.
 */
export const PREVIOUS_TERMS_TEXT =
  'TERMS & CONDITIONS – HOME COMFORT FURNITURE INC.\n\n' +
  'All sales are final. No refunds, exchanges or cancellations for change of mind. Deposits and special orders are non-refundable for customer cancellations. No store warranty unless stated in writing. Electric fireplaces are excluded from store warranty. Floor models and clearance items are sold as-is with disclosed imperfections. Full payment is required before pickup or delivery. Customers must inspect items at pickup and are responsible for their own transportation. Pickup is required within 5 days of availability or disclosed storage fees may apply. Visible damage or missing items should be reported in writing within 24 hours with proof of purchase and photos. Customers are responsible for measurements, accessibility, product fit and packaging disposal. Additional charges may apply for failed deliveries or redelivery. Delivery times are estimates and delays may occur. Minor colour and material variations are normal. By purchasing, the customer acknowledges and accepts these terms. All applicable statutory consumer rights remain protected.';

/**
 * "Note on invoice" (client 2026-12-20): one line typed per bill at checkout, empty by default.
 * This is only the example shown in the empty box.
 */
export const INVOICE_NOTE_EXAMPLE = 'Our delivery team will call you before delivery.';
export const INVOICE_NOTE_MAX = 150;
