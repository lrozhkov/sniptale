import { expect, it } from 'vitest';
import { MessageType } from '@sniptale/runtime-contracts/messaging/message-types';
import { parseRuntimeRequestMessage, parseRuntimeResponseForMessage } from './boundary';

it('parses strict aggregate promotion requests and responses', () => {
  expect(
    parseRuntimeRequestMessage({
      aggregate: { id: 'image-1', kind: 'image' },
      type: MessageType.PROMOTE_AGGREGATE_TO_LIBRARY,
    })
  ).toEqual({
    aggregate: { id: 'image-1', kind: 'image' },
    type: MessageType.PROMOTE_AGGREGATE_TO_LIBRARY,
  });
  expect(
    parseRuntimeResponseForMessage(MessageType.PROMOTE_AGGREGATE_TO_LIBRARY, {
      result: 'promoted',
      success: true,
    })
  ).toEqual({ result: 'promoted', success: true });
});

it.each([{ ids: [] }, { ids: ['recording-alias', 'asset-alias'] }])(
  'accepts a scoped promotion result %#',
  ({ ids }) => {
    const response = { promotedMediaIds: ids, result: 'promoted', success: true };
    expect(
      parseRuntimeResponseForMessage(MessageType.PROMOTE_AGGREGATE_TO_LIBRARY, response)
    ).toEqual(response);
  }
);

it.each([{ ids: null }, { ids: 'recording-alias' }, { ids: [null] }, { ids: [123] }])(
  'rejects invalid promotion result %#',
  ({ ids }) => {
    expect(() =>
      parseRuntimeResponseForMessage(MessageType.PROMOTE_AGGREGATE_TO_LIBRARY, {
        promotedMediaIds: ids,
        result: 'promoted',
        success: true,
      })
    ).toThrow();
  }
);

it.each([
  { aggregate: { id: '', kind: 'image' }, type: MessageType.PROMOTE_AGGREGATE_TO_LIBRARY },
  {
    aggregate: { id: 'image-1', kind: 'recording' },
    type: MessageType.PROMOTE_AGGREGATE_TO_LIBRARY,
  },
  {
    aggregate: { extra: true, id: 'image-1', kind: 'image' },
    type: MessageType.PROMOTE_AGGREGATE_TO_LIBRARY,
  },
])('rejects malformed aggregate promotion request %#', (message) => {
  expect(() => parseRuntimeRequestMessage(message)).toThrow();
});
