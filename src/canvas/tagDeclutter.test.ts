import { describe, expect, it } from 'vitest'
import { crowdedTags, type Box, type TagBox } from './tagDeclutter'

const map: Box = { left: 0, top: 0, right: 400, bottom: 800 }
const tag = (left: number, top: number, keep = false): TagBox => ({ box: { left, top, right: left + 100, bottom: top + 24 }, keep })

describe('crowdedTags', () => {
  it('leaves every tag up when none touches another', () => {
    expect(crowdedTags([tag(10, 100), tag(150, 100), tag(10, 200)], [], map).size).toBe(0)
  })

  it('leaves off a tag that covers an earlier one', () => {
    expect([...crowdedTags([tag(10, 100), tag(60, 110), tag(300, 110)], [], map)]).toEqual([1])
  })

  it('lets the tag that must stay win over an earlier one', () => {
    expect([...crowdedTags([tag(10, 100), tag(60, 110, true)], [], map)]).toEqual([0])
  })

  it('leaves off a tag that covers a group name', () => {
    expect([...crowdedTags([tag(10, 100)], [{ left: 80, top: 90, right: 180, bottom: 110 }], map)]).toEqual([0])
  })

  it('leaves off a tag that runs past the map edge, but not one that must stay', () => {
    expect([...crowdedTags([tag(-30, 100), tag(350, 100), tag(10, -5), tag(-30, 300, true)], [], map)]).toEqual([0, 1, 2])
  })

  it('keeps a tag that only touches the edge of another', () => {
    expect(crowdedTags([tag(10, 100), tag(110, 100)], [], map).size).toBe(0)
  })
})
