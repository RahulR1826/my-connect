// ARIA's opening line on a call the customer made to us (Exotel overflow): no sales pitch, MY CONNECT brand.
import { test } from 'node:test';
import assert from 'node:assert/strict';

const { generateOpeningGreeting } = await import('../src/services/conversationService.js');

test('inbound greeting offers help instead of pitching', async () => {
  const line = await generateOpeningGreeting({ inbound: true, customerName: 'Sakasrajithan S', agentName: 'Aria' });
  assert.match(line, /Hi Sakasrajithan, this is Aria, the AI assistant for MY CONNECT\./);
  assert.match(line, /Our team is busy right now, but I can help you\. What can I do for you today\?$/);
  assert.doesNotMatch(line, /calling to|NexusCall/);
});

test('inbound greeting for an unknown caller has no name', async () => {
  assert.match(await generateOpeningGreeting({ inbound: true, customerName: 'there' }), /(^|\. )Hi, this is Aria/);
});

test('inbound greeting keeps a business name the company set', async () => {
  assert.match(await generateOpeningGreeting({ inbound: true, businessName: 'OK BOZ' }), /AI assistant for OK BOZ\./);
});

test('outbound greeting is unchanged', async () => {
  assert.match(await generateOpeningGreeting({ customerName: 'Ravi K' }), /I'm calling to (briefly )?introduce .* Is now a good time for a quick chat\?$/);
});
