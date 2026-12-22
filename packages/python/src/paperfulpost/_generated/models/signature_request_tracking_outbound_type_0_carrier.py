from enum import Enum

class SignatureRequestTrackingOutboundType0Carrier(str, Enum):
    USPS = "usps"

    def __str__(self) -> str:
        return str(self.value)
