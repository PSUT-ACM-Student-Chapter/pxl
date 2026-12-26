package coordinator

// HRWScore computes the exact same deterministic 53-bit Rendezvous Hash score as
// apps/arena/src/lib/icpc-hrw.ts (two 32-bit FNV-1a + Murmur3 fmix32 avalanche lanes).
func HRWScore(workerID, resourceKey string) uint64 {
	var h1 uint32 = 0x811c9dc5
	var h2 uint32 = 0x9e3779b1

	for i := 0; i < len(workerID); i++ {
		ch := uint32(workerID[i])
		h1 = (h1 ^ ch) * 0x01000193
		h2 = (h2 ^ ((ch * 31) & 0xff)) * 0x85ebca6b
	}
	// Domain separator
	h1 = (h1 ^ 0x1f) * 0x01000193
	h2 = (h2 ^ 0x1f) * 0x85ebca6b

	for i := 0; i < len(resourceKey); i++ {
		ch := uint32(resourceKey[i])
		h1 = (h1 ^ ch) * 0x01000193
		h2 = (h2 ^ ((ch * 31) & 0xff)) * 0x85ebca6b
	}

	h1 ^= h2 >> 16
	h1 = (h1 ^ (h1 >> 16)) * 0x85ebca6b
	h1 = (h1 ^ (h1 >> 13)) * 0xc2b2ae35
	h1 = h1 ^ (h1 >> 16)

	h2 ^= h1 >> 16
	h2 = (h2 ^ (h2 >> 16)) * 0x85ebca6b
	h2 = (h2 ^ (h2 >> 13)) * 0xc2b2ae35
	h2 = h2 ^ (h2 >> 16)

	return (uint64(h1) << 21) | uint64(h2>>11)
}

// PickHRWPreferred returns argmax_w HRWScore(w, resourceKey), breaking ties lexicographically.
func PickHRWPreferred(resourceKey string, workerIDs []string) string {
	if resourceKey == "" || len(workerIDs) == 0 {
		return ""
	}
	bestID := ""
	var bestScore uint64
	for _, id := range workerIDs {
		if id == "" {
			continue
		}
		score := HRWScore(id, resourceKey)
		if bestID == "" || score > bestScore || (score == bestScore && id < bestID) {
			bestID = id
			bestScore = score
		}
	}
	return bestID
}
