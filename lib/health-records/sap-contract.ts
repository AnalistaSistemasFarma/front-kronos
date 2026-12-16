/**
 * SAP B1 / SAPSEND contract names for health records. These names live in SAP
 * (UDO, UDFs and the log child table shared with SAPSEND) and cannot be renamed.
 * Code refers to them through these English keys only.
 */
export const SAP_HEALTH_RECORD_LOG_FIELDS = {
  date: 'U_RegSan_Fec', // english-check-ignore: SAP field name (external contract)
  userName: 'U_RegSan_Nom', // english-check-ignore: SAP field name (external contract)
  comment: 'U_RegSan_Com', // english-check-ignore: SAP field name (external contract)
} as const;

export const SAP_HEALTH_RECORD_FIELDS = {
  expiryDate: 'U_Fecha_Vencimiento', // english-check-ignore: SAP field name (external contract)
  marketingStatus: 'U_Estado_Comercializacion', // english-check-ignore: SAP field name (external contract)
} as const;
