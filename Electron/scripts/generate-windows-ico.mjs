import { readFile, writeFile } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

const root = join(dirname(fileURLToPath(import.meta.url)), '..')
const iconDir = join(root, 'apps', 'electron', 'assets', 'icons')
const sizes = [16, 32, 48, 64, 128, 256]
const images = await Promise.all(sizes.map(size => readFile(join(iconDir, `${size}x${size}.png`))))
const header = Buffer.alloc(6 + images.length * 16)
header.writeUInt16LE(0, 0)
header.writeUInt16LE(1, 2)
header.writeUInt16LE(images.length, 4)
let offset = header.length
for (let index = 0; index < images.length; index += 1) {
  const entry = 6 + index * 16
  const size = sizes[index]
  header.writeUInt8(size === 256 ? 0 : size, entry)
  header.writeUInt8(size === 256 ? 0 : size, entry + 1)
  header.writeUInt8(0, entry + 2)
  header.writeUInt8(0, entry + 3)
  header.writeUInt16LE(1, entry + 4)
  header.writeUInt16LE(32, entry + 6)
  header.writeUInt32LE(images[index].length, entry + 8)
  header.writeUInt32LE(offset, entry + 12)
  offset += images[index].length
}
await writeFile(join(iconDir, 'icon.ico'), Buffer.concat([header, ...images]))
console.log(`Windows ICO generated: ${sizes.join(', ')} px`)
