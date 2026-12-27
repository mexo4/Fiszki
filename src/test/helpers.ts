import { FiszkiDB } from '../db/database';
import { newId } from '../model/id';

/** Tworzy świeżą, pustą bazę o unikalnej nazwie – każdy test ma własne dane. */
export function freshDb(): FiszkiDB {
  return new FiszkiDB(`test-${newId()}`);
}
