// jest.config.cjs
/** @type {import('ts-jest').JestConfigWithTsJest} */
module.exports = {
  // Use the ts-jest preset
  preset: 'ts-jest',

  // Set the test environment
  testEnvironment: 'node',

  // Tell Jest to treat .ts files as ESM
  extensionsToTreatAsEsm: ['.ts'],

  // Configure ts-jest to use ESM
  transform: {
    // Use ts-jest for .ts and .tsx files, enabling ESM support
    '^.+\\.tsx?$': [
      'ts-jest',
      {
        useESM: true,
      },
    ],
  },

  // This mapper can help with path aliases and module resolution in ESM
  moduleNameMapper: {
    '^(\\.{1,2}/.*)\\.js$': '$1',
  },
};