const path = require('node:path')
const { isServerApiSource } = require('./coverage-scope.cjs')

const appRoot = path.resolve(__dirname, '../..')

module.exports = (config) => ({
  ...config,
  externals: { nock: 'commonjs nock' },
  module: {
    ...config.module,
    rules: [
      // Meteor's eager context still loads each discovered module ID. Supply
      // empty modules for Node-only tests so every ID remains resolvable.
      { test: /\.test\.[mc]js$/, loader: 'ignore-loader' },
      ...(process.env.TITRA_COVERAGE_RAW ? [{
        test: resource => isServerApiSource(path.relative(appRoot, resource)),
        enforce: 'pre',
        use: [path.resolve(__dirname, 'coverage-loader.cjs')],
      }] : []),
      ...config.module.rules,
    ],
  },
})
