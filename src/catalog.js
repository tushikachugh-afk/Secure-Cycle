'use strict';

// Shared illustrative valuation table used identically by the API and frontend.
const PHONE_MODELS = [
  { id: 'iphone-15', name: 'Apple iPhone 15', brand: 'Apple', basePartsInr: 28500, trustBonusInr: 3200 },
  { id: 'iphone-14', name: 'Apple iPhone 14', brand: 'Apple', basePartsInr: 22400, trustBonusInr: 2600 },
  { id: 'iphone-13', name: 'Apple iPhone 13', brand: 'Apple', basePartsInr: 17800, trustBonusInr: 2100 },
  { id: 'galaxy-s24', name: 'Samsung Galaxy S24', brand: 'Samsung', basePartsInr: 25600, trustBonusInr: 2900 },
  { id: 'galaxy-s23', name: 'Samsung Galaxy S23', brand: 'Samsung', basePartsInr: 19200, trustBonusInr: 2200 },
  { id: 'pixel-8', name: 'Google Pixel 8', brand: 'Google', basePartsInr: 20500, trustBonusInr: 2400 },
  { id: 'oneplus-12', name: 'OnePlus 12', brand: 'OnePlus', basePartsInr: 21000, trustBonusInr: 2300 },
  { id: 'xiaomi-14', name: 'Xiaomi 14', brand: 'Xiaomi', basePartsInr: 18400, trustBonusInr: 1900 }
];

const CONDITION_MULTIPLIERS = {
  Working: 1.0,
  Cracked: 0.62,
  Dead: 0.28
};

const SANITIZATION_METHODS = [
  'NIST SP 800-88 Rev. 1 (Purge)',
  'NIST SP 800-88 Rev. 1 (Clear)',
  'Cryptographic Erasure (Crypto-Erase)',
  'Physical Drive Destruction (Shredding)'
];

const VERIFIED_PROVIDERS = [
  'GreenLoop E-Waste Recyclers (Demo Provider)',
  'EcoVault Certified Sanitizers (Demo Provider)',
  'VeriWipe Recovery Labs (Demo Provider)'
];

function calculateValuation(modelIdOrName, condition, dataStillInside) {
  const model =
    PHONE_MODELS.find((m) => m.id === modelIdOrName || m.name === modelIdOrName) ||
    PHONE_MODELS[0];
  const validCondition = CONDITION_MULTIPLIERS[condition] ? condition : 'Working';
  const multiplier = CONDITION_MULTIPLIERS[validCondition];

  const partsValueInr = Math.round((model.basePartsInr * multiplier) / 100) * 100;

  // Illustrative Trust Premium rewards documented data-free handovers.
  const dataCleared = dataStillInside === false || dataStillInside === 'No' || dataStillInside === 'no';
  const trustFactor = validCondition === 'Dead' ? 0.45 : validCondition === 'Cracked' ? 0.8 : 1.0;
  const rawTrust = model.trustBonusInr * trustFactor * (dataCleared ? 1.0 : 0.6);
  const trustPremiumInr = Math.round(rawTrust / 50) * 50;

  return {
    modelId: model.id,
    modelName: model.name,
    condition: validCondition,
    dataStillInside: !dataCleared,
    partsValueInr,
    trustPremiumInr,
    totalEstimatedInr: partsValueInr + trustPremiumInr,
    disclaimer: 'Illustrative sample values only. Not live market quotes or guaranteed offers.'
  };
}

module.exports = {
  PHONE_MODELS,
  CONDITION_MULTIPLIERS,
  SANITIZATION_METHODS,
  VERIFIED_PROVIDERS,
  calculateValuation
};
