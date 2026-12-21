const path = require('path')
const sign = require('../sign-pear-app/windows/sign')

const tool = path.join('node_modules', '@electron', 'windows-sign', 'vendor', 'signtool.exe')

module.exports = (file) => sign(tool, file)
