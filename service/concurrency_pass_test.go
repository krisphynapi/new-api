package service

import (
	"testing"

	"github.com/QuantumNous/new-api/common"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

func TestConcurrencyPassLocalLeaseGroupTracking(t *testing.T) {
	prevRedis := common.RedisEnabled
	common.RedisEnabled = false
	t.Cleanup(func() { common.RedisEnabled = prevRedis })

	const group = "local-test-day-pass-group"
	ok, err := acquireConcurrencyPassLease(91001, group, "req-a", 2)
	require.NoError(t, err)
	assert.True(t, ok)
	ok, err = acquireConcurrencyPassLease(91001, group, "req-b", 2)
	require.NoError(t, err)
	assert.True(t, ok)

	// Same lease ID is idempotent and refreshes expiry without taking a new slot.
	ok, err = acquireConcurrencyPassLease(91001, group, "req-a", 2)
	require.NoError(t, err)
	assert.True(t, ok)

	ok, err = acquireConcurrencyPassLease(91001, group, "req-c", 2)
	require.NoError(t, err)
	assert.False(t, ok)

	inUse, err := GetConcurrencyPassInUse(91001, group)
	require.NoError(t, err)
	assert.Equal(t, 2, inUse)

	// Another user's in-flight request is counted in the group-level total.
	ok, err = acquireConcurrencyPassLease(91002, group, "req-d", 1)
	require.NoError(t, err)
	assert.True(t, ok)
	groupInUse, err := GetConcurrencyPassGroupInUse(group)
	require.NoError(t, err)
	assert.Equal(t, 3, groupInUse)

	require.NoError(t, releaseConcurrencyPassLeaseRaw(91001, group, "req-a"))
	require.NoError(t, releaseConcurrencyPassLeaseRaw(91002, group, "req-d"))
	inUse, err = GetConcurrencyPassInUse(91001, group)
	require.NoError(t, err)
	assert.Equal(t, 1, inUse)
	groupInUse, err = GetConcurrencyPassGroupInUse(group)
	require.NoError(t, err)
	assert.Equal(t, 1, groupInUse)

	// Releasing the last slot frees the group tracking entry.
	require.NoError(t, releaseConcurrencyPassLeaseRaw(91001, group, "req-b"))
	groupInUse, err = GetConcurrencyPassGroupInUse(group)
	require.NoError(t, err)
	assert.Equal(t, 0, groupInUse)
}
