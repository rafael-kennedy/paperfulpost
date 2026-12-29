from enum import StrEnum

class SignatureRequestTrackingOutboundType0Carrier(StrEnum):
    USPS = "usps"

    def __str__(self) -> str:
        return str(self.value)
