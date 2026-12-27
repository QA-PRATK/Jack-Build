export const GSTIN_REGEX = /^[0-3][0-9][A-Z]{5}[0-9]{4}[A-Z][1-9A-Z]Z[0-9A-Z]$/;
export const MOBILE_REGEX = /^[6-9]\d{9}$/;
export const SHOP_CODE_REGEX = /^\d{4}$/;
// Allowed GST slabs in basis points (1800 = 18%)
export const GST_RATES_BP = [0, 250, 500, 1200, 1800, 2800] as const;
