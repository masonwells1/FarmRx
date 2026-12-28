import { ILLINOIS_2027, PURDUE_2027 } from './farmdocDefaults'

function assert(value: unknown, message: string): asserts value {
  if (!value) throw new Error(message)
}

function total(kind: 'corn' | 'soybeans', preset: typeof PURDUE_2027) {
  return preset[kind].lines.reduce((sum, line) => sum + line.amount_per_acre, 0)
}

assert(total('corn', PURDUE_2027) === 1178, 'Purdue 2027 average-soil corn costs should total $1,178/ac.')
assert(total('soybeans', PURDUE_2027) === 838, 'Purdue 2027 average-soil soybean costs should total $838/ac.')
assert(PURDUE_2027.corn.expected_yield_per_acre === 200 && PURDUE_2027.corn.expected_price_per_bushel === 5.1, 'Purdue corn yield and price assumptions changed.')
assert(PURDUE_2027.soybeans.expected_yield_per_acre === 60 && PURDUE_2027.soybeans.expected_price_per_bushel === 12.25, 'Purdue soybean yield and price assumptions changed.')
assert(ILLINOIS_2027.corn.lines.reduce((sum, line) => sum + line.amount_per_acre, 0) === 1206, 'Illinois 2027 central-high corn total costs should be $1,206/ac.')
assert(ILLINOIS_2027.soybeans.lines.reduce((sum, line) => sum + line.amount_per_acre, 0) === 855, 'Illinois 2027 central-high soybean total costs should be $855/ac.')
assert(ILLINOIS_2027.corn.expected_yield_per_acre === 245 && ILLINOIS_2027.corn.expected_price_per_bushel === 5, 'Illinois corn yield and price assumptions changed.')
assert(ILLINOIS_2027.soybeans.expected_yield_per_acre === 77 && ILLINOIS_2027.soybeans.expected_price_per_bushel === 12, 'Illinois soybean yield and price assumptions changed.')
console.log('Farmdoc and Purdue 2027 preset regression passed.')
