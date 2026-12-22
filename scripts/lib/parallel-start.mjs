// Separate thread per isolated checkout. Only the lead can update the campaign
// or modify shared Git metadata. start() writes this task's baseline only.
import {workerData} from 'node:worker_threads';
import {start} from '../task.mjs';

start(workerData.input,workerData.options);
