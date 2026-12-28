const path = require('node:path')
const { isServerApiSource } = require('./coverage-scope.cjs')

const appRoot = path.resolve(__dirname, '../..')

module.exports = (config) => ({
  ...config,
  // Meteor discovers *.test.mjs and *.test.cjs as well. Those files run under node --test
  // and read source files directly, so keep them out of the Meteor bundle.
  plugins: [
    ...(config.plugins || []),
    new (require('@rspack/core').IgnorePlugin)({ resourceRegExp: /\.test\.[mc]js$/ }),
  ],
  externals: { nock: 'commonjs nock' },
  module: {
    ...config.module,
    rules: [
      ...(process.env.TITRA_COVERAGE_RAW ? [{
        test: resource => isServerApiSource(path.relative(appRoot, resource)),
        enforce: 'pre',
        use: [path.resolve(__dirname, 'coverage-loader.cjs')],
      }] : []),
      ...config.module.rules,
    ],
  },
})
