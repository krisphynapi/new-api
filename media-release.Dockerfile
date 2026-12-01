FROM golang:1.26.10-alpine AS builder
ENV GO111MODULE=on CGO_ENABLED=0 GOWORK=off GOEXPERIMENT=greenteagc GOMAXPROCS=2
WORKDIR /build
COPY go.mod go.sum ./
COPY relaykit/go.mod ./relaykit/go.mod
RUN go mod download
COPY . .
RUN go build -p 2 -ldflags "-s -w -X github.com/QuantumNous/new-api/common.Version=media-checkin-20261113" -o new-api
FROM newapi:group-save-hotfix-20261113
COPY --from=builder /build/new-api /new-api
