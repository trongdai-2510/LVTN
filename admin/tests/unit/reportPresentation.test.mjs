import assert from 'node:assert/strict';
import test from 'node:test';
import {reportDuration,reportPeriod,reportDate} from '../../src/features/dashboard/reportPresentation.ts';
test('report durations keep missing measurements distinct from zero and show useful units',()=>{
 assert.equal(reportDuration(null),'Chưa đủ mốc');assert.equal(reportDuration(0),'0 phút');assert.equal(reportDuration(0.5),'Dưới 1 phút');assert.equal(reportDuration(60),'1 giờ');assert.equal(reportDuration(125),'2 giờ 5 phút');assert.equal(reportDuration(1500),'1 ngày 1 giờ');
});
test('report periods are inclusive across month and year boundaries',()=>{
 assert.deepEqual(reportPeriod(7,'2026-01-03'),{from:'2025-12-28',to:'2026-01-03'});assert.deepEqual(reportPeriod(1,'2026-12-08'),{from:'2026-12-08',to:'2026-12-08'});assert.equal(reportDate('2026-12-08'),'08/12/2026');
});
